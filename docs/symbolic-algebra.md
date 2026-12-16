# Symbolic algebra

The current solver handles real polynomial equations of degree at most two, with rational coefficients, `x`/`X`, parentheses, explicit or implicit multiplication, and division by nonzero constants. Linear and quadratic roots are returned exactly when rational; positive nonsquare discriminants are represented symbolically. Complex roots, rational functions, denominator restrictions, higher-degree equations, and completeness proofs are not supported. The solver rejects unsupported forms rather than treating them as solved.

The implementation supports the bounded real polynomial solver described above. General symbolic simplification, rational functions, denominator restrictions and completeness proofs are not implemented. The capabilities endpoint reports the supported subset; no claims about complete solution sets are made.
