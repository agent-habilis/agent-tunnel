// The local app of the `port-*` scenarios. It uses root-absolute URLs everywhere, as most
// apps do.

import type { Server } from "bun";

import type { Context } from "./scenario";

export const appPage = (title: string, body = "") => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head>
<body><h1>${title}</h1>${body}</body></html>`;

/** Start the app on `port`, or on a free port. */
export async function localApp(ctx: Context, port = 0): Promise<Server<undefined>> {
  let lastLogin: [string, string][] = [];
  const html = (text: string) => new Response(text, { headers: { "content-type": "text/html; charset=utf-8" } });
  const server: Server<undefined> = Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      const url = new URL(request.url);
      switch (url.pathname) {
        case "/":
          return html(
            appPage(
              "Port home",
              `<a id="about" href="/about">About</a>
               <form id="login" method="post" action="/login"><input name="user" value="ada"></form>`,
            ),
          );
        case "/about":
          return html(appPage("About", '<a id="home" href="/">Home</a>'));
        case "/welcome":
          return html(appPage(`Welcome ${url.searchParams.get("user")}`));
        case "/login": {
          lastLogin = [];
          request.headers.forEach((value, name) => lastLogin.push([name, value]));
          const form = await request.formData();
          // An absolute redirect to itself, as many frameworks send.
          return Response.redirect(`http://localhost:${server.port}/welcome?user=${form.get("user")}`, 303);
        }
        case "/survey": {
          if (request.method === "GET") {
            return html(
              appPage(
                "Survey form",
                `<form id="survey" method="post" action="/survey" enctype="multipart/form-data">
                   <input name="user" value="ada"><input name="note" value="café & co">
                   <input type="file" name="upload"><button id="send" name="go" value="yes">Send</button>
                 </form>`,
              ),
            );
          }
          const form = await request.formData();
          const upload = form.get("upload");
          const file = upload instanceof File ? `${upload.name}:${await upload.text()}` : "none";
          // A 200 answer, not a redirect: the page that the post itself returns.
          return html(appPage(`Got ${form.get("user")} | ${form.get("note")} | go=${form.get("go")} | ${file}`));
        }
        case "/api/last-login":
          return Response.json(lastLogin);
        case "/style.css":
          return new Response("h1 { color: rgb(1, 2, 3) }", { headers: { "content-type": "text/css" } });
        case "/app.js":
          return new Response('document.body.dataset.script = "ran"', { headers: { "content-type": "text/javascript" } });
        case "/api/echo":
          return Response.json({
            method: request.method,
            body: await request.text(),
            origin: request.headers.get("origin"),
            referer: request.headers.get("referer"),
          });
      }
      return new Response("not found", { status: 404 });
    },
  });
  await ctx.adopt(server);
  return server;
}
