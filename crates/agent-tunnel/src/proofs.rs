//! Kani proofs of the provider's pure cores. `cargo task kani` runs them.

use crate::site::{self, Ranged, Spec};
use crate::{encoding, listing};

/// A spec of any kind with any bounds: the 3 kinds by a selector.
fn any_spec() -> Spec {
    let (first, second): (u64, u64) = (kani::any(), kani::any());
    match kani::any::<u8>() % 3 {
        0 => Spec::Suffix(first),
        1 => Spec::From(first),
        _ => Spec::Span(first, second),
    }
}

/// Whatever a `Range` header asks of a file of any size, a part that goes out
/// is not empty and lies inside the file, a refusal is a range past the end,
/// and only a span that ends before it starts gives the whole file.
#[kani::proof]
fn a_resolved_range_lies_inside_the_file() {
    let spec = any_spec();
    let size: u64 = kani::any();
    match site::resolve(spec, size) {
        Ranged::Part(bytes) => {
            kani::cover!(bytes.end == size, "a part up to the last byte");
            kani::cover!(bytes.end < size, "a part before the end");
            assert!(bytes.start < bytes.end, "a part is not empty");
            assert!(bytes.end <= size, "a part ends inside the file");
            if let Spec::Span(start, end) = spec {
                assert!(bytes.start == start, "a span starts where it says");
                assert!(
                    bytes.end == end.min(size - 1) + 1,
                    "a span ends where it says, or at the end"
                );
            }
        }
        Ranged::Unsatisfiable => {
            kani::cover!(matches!(spec, Spec::Suffix(0)), "an empty suffix");
            let past_the_end = match spec {
                Spec::Suffix(suffix) => suffix == 0 || size == 0,
                Spec::From(start) | Spec::Span(start, _) => start >= size,
            };
            assert!(
                past_the_end,
                "a refusal is an empty suffix or a start past the end"
            );
        }
        Ranged::Whole => {
            kani::cover!(true, "a span that ends before it starts");
            assert!(
                matches!(spec, Spec::Span(start, end) if start > end),
                "only a backwards span gives the whole file"
            );
        }
    }
}

/// Any modified time of a file, in milliseconds since the Unix epoch, gives a
/// date with no overflow, a month of 1 to 12, a day that the month has, and a
/// second of the day under 86 400: the listing never panics on a date.
#[kani::proof]
fn any_time_gives_a_real_date() {
    let ms: i64 = kani::any();
    let (days, of_day) = listing::days_of(ms);
    let (year, month, day) = listing::civil_from_days(days);
    kani::cover!(month == 2 && day == 29, "a leap day");
    kani::cover!(ms < 0, "a time before 1970");
    assert!((0..86_400).contains(&of_day), "a second of the day");
    assert!((1..=12).contains(&month), "a month of the year");
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let last = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    assert!((1..=last).contains(&day), "a day that the month has");
}

/// Any q-value text of up to 5 bytes is a weight of 0 to 1000 thousandths, or
/// none: a weight never goes over the weight of a coding with no q.
#[kani::proof]
#[kani::unwind(6)]
fn a_qvalue_is_at_most_1000() {
    let bytes: [u8; 5] = [
        kani::any(),
        kani::any(),
        kani::any(),
        kani::any(),
        kani::any(),
    ];
    let len: usize = kani::any();
    kani::assume(len <= bytes.len());
    let Ok(text) = str::from_utf8(&bytes[..len]) else {
        return;
    };
    match encoding::qvalue(text) {
        Some(weight) => {
            kani::cover!(weight == 1000, "q=1");
            kani::cover!(weight == 0, "q=0");
            kani::cover!(weight == 999, "q=0.999");
            assert!(
                weight <= 1000,
                "no q-value outweighs a coding sent with no q, which weighs 1000"
            );
        }
        None => {
            kani::cover!(true, "not a q-value");
        }
    }
}
