# ADR 0001: Use exact rational arithmetic for finite decimal inputs

**Status:** Accepted

Represent integer and finite decimal expressions as reduced arbitrary-precision rational values in Rust. This ensures `0.1 + 0.2` has exact value `3/10`; decimal text is rounded only for display. This does not solve symbolic expressions or certify interpretation of word problems.
