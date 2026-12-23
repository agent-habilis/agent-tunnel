use std::time::Duration;

use agent_tunnel_proto::{
    PIPE_ALPN, PIPE_TOKEN_LEN, PipeHello, PipeMode, PipeReply, PipeTicket, encode_head, read_head,
};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    Connection, Incoming, RecvStream, SendStream,
};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, EndpointAddr};
use tokio::sync::Mutex;
use tokio::task::JoinSet;
use tokio::time;

use super::{Link, PipeError, codes, endpoint as pipe_endpoint};
use crate::provider::Reach;

const ONLINE_TIMEOUT: Duration = Duration::from_secs(10);

/// A peer that dials and says nothing is dropped after this long.
const HELLO_TIMEOUT: Duration = Duration::from_secs(10);

/// How long a refused peer has to read the reason.
const REFUSAL_TIMEOUT: Duration = Duration::from_secs(3);

/// The side of a pipe that makes the ticket, and waits for the guest.
#[derive(Debug)]
pub struct PipeHost {
    endpoint: Endpoint,
    token: [u8; PIPE_TOKEN_LEN],
    mode: PipeMode,
    /// True once a guest has the pipe. Held by the call that waits for one.
    taken: Mutex<bool>,
}

/// A peer that said hello, before the answer.
struct Caller {
    connection: Connection,
    send: SendStream,
    recv: RecvStream,
    hello: PipeHello,
}

impl PipeHost {
    /// Bind the endpoint, and wait for a relay if `reach` has any.
    ///
    /// # Errors
    /// The endpoint does not bind, or no relay answers.
    pub async fn bind(reach: Reach, mode: PipeMode) -> Result<Self, PipeError> {
        let mut token = [0; PIPE_TOKEN_LEN];
        getrandom::fill(&mut token).map_err(std::io::Error::from)?;
        let online = matches!(reach, Reach::Internet { .. });
        let endpoint = pipe_endpoint::bind(reach, vec![PIPE_ALPN.to_vec()]).await?;
        if online
            && time::timeout(ONLINE_TIMEOUT, endpoint.online())
                .await
                .is_err()
        {
            pipe_endpoint::close(&endpoint).await;
            return Err(PipeError::NoRelay);
        }
        Ok(Self {
            endpoint,
            token,
            mode,
            taken: Mutex::new(false),
        })
    }

    /// The address of the host, for a guest on the same network.
    #[must_use]
    pub fn address(&self) -> EndpointAddr {
        self.endpoint.addr()
    }

    /// The secret of the pipe.
    #[must_use]
    pub fn token(&self) -> [u8; PIPE_TOKEN_LEN] {
        self.token
    }

    /// The ticket of the pipe.
    ///
    /// # Errors
    /// The host is on no relay.
    pub fn ticket(&self) -> Result<PipeTicket, PipeError> {
        let relay = self.address().relay_urls().next().cloned();
        Ok(PipeTicket {
            id: self.endpoint.id(),
            token: self.token,
            relay: relay.ok_or(PipeError::NoRelay)?,
        })
    }

    /// Wait for the first peer with the token. Every other one is refused,
    /// before it and after it. A second call waits for the first one.
    ///
    /// # Errors
    /// The endpoint closed, or an earlier call got the guest.
    pub async fn accept(&self) -> Result<Link, PipeError> {
        let mut taken = self.taken.lock().await;
        if *taken {
            return Err(PipeError::Taken);
        }
        // Side by side: a peer that says nothing does not block the others.
        let mut hellos = JoinSet::new();
        loop {
            tokio::select! {
                incoming = self.endpoint.accept() => {
                    let incoming = incoming.ok_or(PipeError::Stopped)?;
                    hellos.spawn(greeted(incoming));
                }
                // Any result, and not only a caller: a pattern that does not
                // match turns the branch off until the next peer dials.
                Some(greeted) = hellos.join_next() => {
                    let Ok(Some(caller)) = greeted else { continue };
                    if let Some(link) = self.answer(caller).await {
                        *taken = true;
                        tokio::spawn(refuse_the_rest(self.endpoint.clone(), self.token, hellos));
                        return Ok(link);
                    }
                }
            }
        }
    }

    /// Stop to wait.
    pub async fn close(&self) {
        pipe_endpoint::close(&self.endpoint).await;
    }

    /// The link, if `caller` has the token and expects the same directions.
    async fn answer(&self, mut caller: Caller) -> Option<Link> {
        let reply = if !same_token(self.token, caller.hello.token) {
            PipeReply::WrongToken
        } else if caller.hello.mode == self.mode {
            PipeReply::Accepted
        } else {
            PipeReply::WrongMode
        };
        if reply != PipeReply::Accepted {
            tokio::spawn(refuse(caller, reply));
            return None;
        }
        // A guest that is gone already has not used the ticket.
        let head = encode_head(&reply).ok()?;
        caller.send.write_all(&head).await.ok()?;
        Some(Link {
            endpoint: self.endpoint.clone(),
            connection: caller.connection,
            send: caller.send,
            recv: caller.recv,
        })
    }
}

/// In constant time, so that the time of a refusal says nothing of the token.
fn same_token(ours: [u8; PIPE_TOKEN_LEN], theirs: [u8; PIPE_TOKEN_LEN]) -> bool {
    use subtle::ConstantTimeEq as _;

    ours.ct_eq(&theirs).into()
}

/// The hello of a peer, or `None` if it does not say one.
async fn greeted(incoming: Incoming) -> Option<Caller> {
    let hello = async {
        let connection = incoming.await.ok()?;
        let (send, mut recv) = connection.accept_bi().await.ok()?;
        let hello = read_head(&mut recv).await.ok()?;
        Some(Caller {
            connection,
            send,
            recv,
            hello,
        })
    };
    time::timeout(HELLO_TIMEOUT, hello).await.ok().flatten()
}

async fn refuse(mut caller: Caller, reply: PipeReply) {
    let told = async {
        let head = encode_head(&reply).ok()?;
        caller.send.write_all(&head).await.ok()?;
        caller.send.finish().ok()?;
        caller.send.stopped().await.ok()
    };
    if time::timeout(REFUSAL_TIMEOUT, told).await.is_err() {
        tracing::debug!("a refused peer did not read the reason");
    }
    caller.connection.close(codes::REFUSED, b"refused");
}

/// Tell the late peers why they get nothing, until the endpoint closes.
async fn refuse_the_rest(
    endpoint: Endpoint,
    token: [u8; PIPE_TOKEN_LEN],
    mut hellos: JoinSet<Option<Caller>>,
) {
    loop {
        tokio::select! {
            incoming = endpoint.accept() => {
                let Some(incoming) = incoming else { return };
                hellos.spawn(greeted(incoming));
            }
            Some(greeted) = hellos.join_next() => {
                let Ok(Some(caller)) = greeted else { continue };
                let reply = if same_token(token, caller.hello.token) {
                    PipeReply::Taken
                } else {
                    PipeReply::WrongToken
                };
                tokio::spawn(refuse(caller, reply));
            }
        }
    }
}
