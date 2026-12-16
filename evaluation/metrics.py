from __future__ import annotations
from collections import Counter, defaultdict
from decimal import Decimal, DecimalException
import random
import re
from typing import Any

FINAL = re.compile(r"####\s*([-+]?\d+(?:\.\d+)?)")

def numeric(value: Any) -> Decimal | None:
    text = str(value).strip().replace(",", "")
    match = FINAL.search(text)
    if match: text = match.group(1)
    try:
        if "/" in text:
            numerator, denominator = text.split("/", 1)
            return Decimal(numerator) / Decimal(denominator)
        number = Decimal(text)
        return number if number.is_finite() else None
    except (DecimalException, ValueError, ZeroDivisionError): return None

def score(rows: list[dict[str, Any]]) -> dict[str, Any]:
    eligible = [r for r in rows if r.get("reference_answer") is not None and r.get("prediction") is not None]
    exact = numeric_hits = 0
    for row in eligible:
        pred, ref = str(row["prediction"]).strip(), str(row["reference_answer"]).strip()
        exact += int(pred == ref)
        a, b = numeric(pred), numeric(ref)
        numeric_hits += int(a is not None and b is not None and a == b)
    n = len(eligible)
    errors = Counter(r.get("error_category", "unclassified") for r in rows if r.get("error_category"))
    def rate(hit: int) -> dict[str, Any]: return _proportion(hit, n)
    return {"examples_received": len(rows), "eligible_answer_examples": n,
            "exact_answer_accuracy": rate(exact), "numeric_equivalence_accuracy": rate(numeric_hits),
            "mathir_schema_validity": _rate(rows, "schema_valid"), "executable_plan_rate": _rate(rows, "executable"),
            "execution_success_rate": _rate(rows, "execution_success"),
            "constraint_satisfaction_rate": _rate(rows, "constraints_satisfied"),
            "independent_verification_coverage": _rate(rows, "independently_verified"),
            "verified_answer_accuracy": _verified_accuracy(eligible),
            "incorrect_answer_verification_pass_rate": _incorrect_pass_rate(eligible),
            "abstention_rate": _rate(rows, "abstained"),
            "answerability_metrics": _answerability_metrics(rows),
            "error_categories": dict(sorted(errors.items())),
            "interpretation_accuracy": _annotated_accuracy(rows),
            "error_localization_accuracy": _localization_accuracy(rows),
            "alternative_path_agreement": _rate(rows, "alternative_paths_agree"),
            "breakdowns": _breakdowns(rows),
            "latency_ms": _latency([r["latency_ms"] for r in rows if isinstance(r.get("latency_ms"),(int,float))]),
            "inference_cost_usd": sum(float(r.get("cost_usd", 0) or 0) for r in rows)}

def _annotated_accuracy(rows: list[dict[str, Any]]) -> dict[str, Any]:
    data=[r for r in rows if isinstance(r.get("interpretation_correct"), bool)]
    hits=sum(r["interpretation_correct"] for r in data)
    return _proportion(hits,len(data))

def _localization_accuracy(rows: list[dict[str, Any]]) -> dict[str, Any]:
    data=[r for r in rows if isinstance(r.get("labeled_error_category"), str) and isinstance(r.get("error_category"), str)]
    hits=sum(r["labeled_error_category"] == r["error_category"] for r in data)
    return _proportion(hits,len(data))

def _breakdowns(rows: list[dict[str, Any]]) -> dict[str, Any]:
    fields=("dataset_id","model","category","operation_count","question_length_bucket",
            "numerical_complexity","uses_fractions","uses_percentages","uses_unit_conversion",
            "has_irrelevant_information","interpretation_ambiguity","execution_depth","error_category")
    result: dict[str, Any]={}
    for field in fields:
        groups: dict[str,list[dict[str,Any]]]=defaultdict(list)
        for row in rows:
            value=row.get(field)
            if field == "question_length_bucket" and value is None:
                source=row.get("source_text",row.get("question"))
                if isinstance(source,str):
                    length=len(source)
                    value="short" if length < 80 else "medium" if length < 240 else "long"
            if value is not None: groups[str(value).lower() if isinstance(value,bool) else str(value)].append(row)
        result[field]={key:{"examples":len(group),"numeric_equivalence_accuracy":_group_accuracy(group)} for key,group in sorted(groups.items())}
    return result

def _group_accuracy(rows: list[dict[str,Any]]) -> dict[str, Any]:
    eligible=[r for r in rows if r.get("reference_answer") is not None and r.get("prediction") is not None]
    hits=sum(numeric(r["prediction"]) is not None and numeric(r["prediction"]) == numeric(r["reference_answer"]) for r in eligible)
    return _proportion(hits,len(eligible))

def _proportion(hits: int, denominator: int) -> dict[str, Any]:
    if denominator == 0: return {"count":hits,"denominator":0,"rate":None,"confidence_interval_95":None}
    z=1.959963984540054; p=hits/denominator; d=1+z*z/denominator
    center=(p+z*z/(2*denominator))/d
    margin=z*((p*(1-p)/denominator+z*z/(4*denominator**2))**0.5)/d
    return {"count":hits,"denominator":denominator,"rate":p,"confidence_interval_95":[max(0,center-margin),min(1,center+margin)]}

def paired_accuracy_comparison(left: list[dict[str,Any]], right: list[dict[str,Any]], *, seed: int=0, resamples: int=5000) -> dict[str,Any]:
    """Paired percentile-bootstrap difference (right minus left) by stable example_id."""
    def indexed(rows: list[dict[str,Any]]) -> dict[str,tuple[str,str]]:
        out={}
        for row in rows:
            key=row.get("example_id"); ref=row.get("reference_answer"); pred=row.get("prediction")
            if key is not None and ref is not None and pred is not None:
                stable_key = str(key)
                if stable_key in out: raise ValueError(f"duplicate example_id in paired predictions: {stable_key}")
                out[stable_key]=(str(ref),str(pred))
        return out
    a,b=indexed(left),indexed(right); common=sorted(a.keys() & b.keys())
    if any(a[k][0] != b[k][0] for k in common): raise ValueError("paired examples have mismatched reference answers")
    outcomes=[]
    for key in common:
        ref=numeric(a[key][0]); pa=numeric(a[key][1]); pb=numeric(b[key][1])
        if None not in (ref,pa,pb): outcomes.append((int(pa==ref),int(pb==ref)))
    if not outcomes: return {"paired_examples":0,"left_accuracy":None,"right_accuracy":None,"difference_right_minus_left":None,"confidence_interval_95":None}
    differences=[b_hit-a_hit for a_hit,b_hit in outcomes]
    rng=random.Random(seed); samples=[]
    for _ in range(max(100,resamples)):
        samples.append(sum(differences[rng.randrange(len(differences))] for _ in differences)/len(differences))
    samples.sort()
    def quantile(p:float)->float: return samples[round((len(samples)-1)*p)]
    return {"paired_examples":len(outcomes),"left_accuracy":sum(a for a,_ in outcomes)/len(outcomes),"right_accuracy":sum(b for _,b in outcomes)/len(outcomes),"difference_right_minus_left":sum(differences)/len(differences),"confidence_interval_95":[quantile(.025),quantile(.975)],"method":"paired percentile bootstrap","seed":seed,"resamples":len(samples)}

def _rate(rows: list[dict[str, Any]], key: str) -> dict[str, Any]:
    measured=[r for r in rows if key in r and r[key] is not None]; count=sum(bool(r[key]) for r in measured)
    return _proportion(count,len(measured))
def _verified_accuracy(rows: list[dict[str, Any]]) -> dict[str, Any]:
    data=[r for r in rows if r.get("independently_verified") and numeric(r.get("prediction")) is not None and numeric(r.get("reference_answer")) is not None]
    hits=sum(numeric(r["prediction"])==numeric(r["reference_answer"]) for r in data)
    return _proportion(hits,len(data))
def _incorrect_pass_rate(rows: list[dict[str, Any]]) -> dict[str, Any]:
    data=[r for r in rows if r.get("independently_verified") and r.get("verification_pass") is not None and numeric(r["prediction"]) is not None and numeric(r["reference_answer"]) is not None and numeric(r["prediction"])!=numeric(r["reference_answer"])]
    hits=sum(bool(r["verification_pass"]) for r in data)
    return _proportion(hits,len(data))

def _answerability_metrics(rows: list[dict[str, Any]]) -> dict[str, Any]:
    unanswerable = [r for r in rows if r.get("answer_status") == "unanswerable"]
    unanswerable_labeled = [r for r in unanswerable if isinstance(r.get("abstained"), bool)]
    answerable = [r for r in rows if r.get("answer_status") == "answerable"]
    answerable_labeled = [r for r in answerable if isinstance(r.get("abstained"), bool)]
    abstained_correctly = sum(r["abstained"] for r in unanswerable_labeled)
    hallucinations = sum(not r["abstained"] for r in unanswerable_labeled)
    answerable_abstentions = sum(r["abstained"] for r in answerable_labeled)
    return {
        "unanswerable_examples": len(unanswerable),
        "annotated_unanswerable_examples": len(unanswerable_labeled),
        "correct_unanswerable_abstention_rate": _proportion(abstained_correctly, len(unanswerable_labeled)),
        "unanswerable_answer_rate": _proportion(hallucinations, len(unanswerable_labeled)),
        "answerable_examples": len(answerable),
        "annotated_answerable_examples": len(answerable_labeled),
        "answerable_abstention_rate": _proportion(answerable_abstentions, len(answerable_labeled)),
    }
def _latency(values: list[float]) -> dict[str, Any]:
    values=[value for value in values if value >= 0]
    if not values: return {"sample_size":0,"median_ms":None,"p95_ms":None}
    values=sorted(values)
    def q(p:float)->float: return values[max(0, min(len(values)-1, int((len(values)-1)*p+0.5)))]
    return {"sample_size":len(values),"median_ms":q(.5),"p95_ms":q(.95)}
