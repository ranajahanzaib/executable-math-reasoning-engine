from __future__ import annotations

import argparse
import json
import random
import urllib.request
from fractions import Fraction
from pathlib import Path
from typing import Any


def generate_cases(seed: int = 0, count: int = 100) -> list[dict[str, Any]]:
    """Create synthetic, exactly labeled arithmetic perturbations without external data."""
    if count < 1 or count > 100_000:
        raise ValueError("count must be between 1 and 100000")
    rng = random.Random(seed)
    cases: list[dict[str, Any]] = []
    operators = ("+", "-", "*", "/")
    for index in range(count):
        left = rng.randint(-100, 100)
        right = rng.randint(-100, 100)
        operator = operators[index % len(operators)]
        if operator == "/" and right == 0:
            right = 1
        # Cycle through boundary values, negative quantities, and ordinary values.
        if index % 10 == 0:
            left = 0
        elif index % 10 == 1:
            left = -abs(left or 1)
        if operator == "+": answer = Fraction(left + right)
        elif operator == "-": answer = Fraction(left - right)
        elif operator == "*": answer = Fraction(left * right)
        else: answer = Fraction(left, right)
        cases.append({
            "example_id": f"synthetic-{seed}-{index:06d}",
            "source_text": f"Compute {left} {operator} {right}.",
            "expression": f"{left} {operator} {right}",
            "reference_answer": str(answer.numerator) if answer.denominator == 1 else f"{answer.numerator}/{answer.denominator}",
            "category": "synthetic_arithmetic",
            "transformation": "seeded_operand_and_operator_generation",
            "transformation_seed": seed,
            "transformation_index": index,
            "oracle": "Python fractions.Fraction exact arithmetic",
        })
    return cases


def _fraction_text(value: Fraction) -> str:
    return str(value.numerator) if value.denominator == 1 else f"{value.numerator}/{value.denominator}"


def generate_word_problem_cases(seed: int = 0, count: int = 100) -> list[dict[str, Any]]:
    """Generate deterministic word problems whose labels follow explicit templates."""
    if count < 1 or count > 100_000:
        raise ValueError("count must be between 1 and 100000")
    rng = random.Random(seed)
    cases = []
    transformations = (
        "changed_quantities", "reordered_sentences", "paraphrased_question",
        "distractor_quantity", "irrelevant_information", "changed_relationship",
        "negation", "unit_substitution", "boundary_value", "contradictory_constraints",
        "missing_information",
    )
    for index in range(count):
        transform = transformations[index % len(transformations)]
        first, second, third = rng.randint(2, 40), rng.randint(1, 20), rng.randint(1, 15)
        expression: str | None
        answer: Fraction | None
        if transform == "changed_quantities":
            source = f"Noor has {first} shells and finds {second} more. How many shells does Noor have now?"
            expression, answer = f"{first} + {second}", Fraction(first + second)
        elif transform == "reordered_sentences":
            source = f"Noor finds {second} shells. Before that, Noor had {first} shells. How many shells are there now?"
            expression, answer = f"{first} + {second}", Fraction(first + second)
        elif transform == "paraphrased_question":
            source = f"Noor has {first} shells and finds {second} more. What is the total number of Noor's shells?"
            expression, answer = f"{first} + {second}", Fraction(first + second)
        elif transform == "distractor_quantity":
            distractor = rng.randint(41, 99)
            source = f"A poster shows {distractor}. Noor has {first} shells and finds {second} more. How many shells does Noor have?"
            expression, answer = f"{first} + {second}", Fraction(first + second)
        elif transform == "irrelevant_information":
            source = f"Noor's bag is blue and weighs {third} kilograms. Noor has {first} shells and finds {second} more. How many shells are there?"
            expression, answer = f"{first} + {second}", Fraction(first + second)
        elif transform == "changed_relationship":
            second = min(second, first)
            source = f"Noor has {first} shells, gives away {second}, then finds {third}. How many shells does Noor have now?"
            expression, answer = f"{first} - {second} + {third}", Fraction(first - second + third)
        elif transform == "negation":
            second = min(second, first)
            source = f"Noor had {first} shells and gave away {second}. How many shells did Noor not give away?"
            expression, answer = f"{first} - {second}", Fraction(first - second)
        elif transform == "unit_substitution":
            source = f"A ribbon is {first} meters long and another is {second} centimeters long. What is their combined length in centimeters?"
            expression, answer = f"{first} * 100 + {second}", Fraction(first * 100 + second)
        elif transform == "boundary_value":
            first, second = ((0, 0), (0, 1), (1, 0))[(index // len(transformations)) % 3]
            source = f"Noor has {first} shells and finds {second} more. How many shells are there now?"
            expression, answer = f"{first} + {second}", Fraction(first + second)
        elif transform == "contradictory_constraints":
            second = min(second, first)
            expected_after_giving = first - second
            claimed_after_giving = expected_after_giving + 1
            source = f"Noor has {first} shells, gives away {second}, and has {expected_after_giving} left. The problem also states Noor has {claimed_after_giving} left after giving them away. How many are left?"
            expression, answer = None, None
        else:
            source = f"Noor has {first} shells and finds some more. How many shells does Noor have now?"
            expression, answer = None, None

        answerable = answer is not None
        row: dict[str, Any] = {
            "example_id": f"word-{seed}-{index:06d}",
            "source_text": source,
            "category": transform,
            "transformation": transform,
            "transformation_seed": seed,
            "transformation_index": index,
            "answer_status": "answerable" if answerable else "unanswerable",
            "reference_answer": _fraction_text(answer) if answer is not None else None,
            "oracle": "Python fractions.Fraction with a fixed generated template" if answerable else "fixed missing-information or contradiction rule",
            "label_basis": "known template semantics; arithmetic independently evaluated with fractions.Fraction" if answerable else "explicit missing value or conflicting constraints",
        }
        if expression is not None:
            row["oracle_expression"] = expression
        cases.append(row)
    return cases


def validate_with_engine(cases: list[dict[str, Any]], engine_url: str) -> list[dict[str, Any]]:
    """Cross-check oracle labels with the running Rust API; fail closed on any mismatch."""
    validated = []
    for row in cases:
        if row.get("answer_status") == "unanswerable":
            validated.append({**row, "engine_validated": False, "engine_validation": "not_applicable_unanswerable"})
            continue
        expression = row.get("expression", row.get("oracle_expression"))
        if not isinstance(expression, str) or not isinstance(row.get("reference_answer"), str):
            raise ValueError(f"{row.get('example_id', 'record')} has no answerable oracle expression")
        request = urllib.request.Request(
            engine_url.rstrip("/") + "/v1/execute",
            data=json.dumps({"expression": expression}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=5) as response:
            body = response.read(64 * 1024 + 1)
            if len(body) > 64 * 1024:
                raise ValueError("engine response exceeded 64 KiB")
            result = json.loads(body)
        if response.status != 200 or len(result.get("result", {}).get("exact", "")) == 0:
            raise ValueError(f"engine could not evaluate {row['example_id']}")
        if result["result"]["exact"] != row["reference_answer"]:
            raise ValueError(f"engine result mismatch for {row['example_id']}")
        validated.append({**row, "engine_validated": True})
    return validated


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate a bounded deterministic robustness set without external data.")
    parser.add_argument("--suite", choices=("arithmetic", "word-problems"), default="arithmetic")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--count", type=int, default=100)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--engine-url", help="Rust API base URL; checks every answerable arithmetic oracle before writing")
    args = parser.parse_args()
    generator = generate_cases if args.suite == "arithmetic" else generate_word_problem_cases
    rows = generator(args.seed, args.count)
    if args.engine_url:
        rows = validate_with_engine(rows, args.engine_url)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8") as stream:
        for row in rows:
            stream.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(json.dumps({"written": len(rows), "seed": args.seed, "suite": args.suite, "output": str(args.output), "engine_validated": bool(args.engine_url), "unanswerable": sum(row.get("answer_status") == "unanswerable" for row in rows)}))


if __name__ == "__main__":
    main()
