# Exact arithmetic

The Rust core stores a rational as a signed arbitrary-precision numerator and positive denominator, reduced by their greatest common divisor. Decimal tokens are converted to powers-of-ten denominators. Division by zero and non-integer or excessive powers return explicit errors. The approximate representation is rounded for display; it is not used as the computation result.

Resource limits: 4096 input characters, 512 numeric literals, 128 nested parentheses, absolute integer exponent at most 1000, and 16,384 bits per computed numerator or denominator. The service still runs inside its request process; these checks bound supported expressions but do not replace process-level isolation.
