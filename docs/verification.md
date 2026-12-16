# Verification guarantees

Execution and verification are separate. Expression results expose `execution_status`, `verification_status`, and per-node `verification_checks`. The compatibility field `verified` is true only when every recorded operation passed the numeric trace checks. A literal without operations has no check and reports `unavailable`.

The trace checker uses integer identities and inverse operations rather than the executor's rational arithmetic methods. It checks recorded numeric values for supported arithmetic, percentages and conversion factors. It shares the integer library with the executor and does not independently parse the input, validate unit definitions, prove a conversion factor, establish the choice of operation, or confirm natural language interpretation. A failed check is reported as `failed`; unsupported rules produce `partial` or `unavailable`.

MathIR results also include numeric trace checks. Their `independently_verified` field remains false because those checks do not establish the plan's grounding or overall correctness. MathIR validates source hashes, quoted spans, ordered references and constraints; assumptions still require review.

The step-check endpoint compares each submitted arithmetic expression with its proposed result using the same evaluator. It does not prove equivalence between successive expressions. Equation-step checking compares normalized polynomial coefficients in its supported subset. There is no natural language semantic checker or general proof kernel. Correct computation cannot establish faithful understanding of a word problem.
