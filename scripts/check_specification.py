"""Validate ledger coverage and print the canonical per-section count table."""
from collections import Counter
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
source = (ROOT / 'docs/product/FEATURES.md').read_text().splitlines()
ledger = (ROOT / 'docs/quality/SPECIFICATION_LEDGER.md').read_text().splitlines()
statuses = ('COMPLETE — VERIFIED', 'IMPLEMENTED — VERIFICATION GAP', 'PARTIAL — IMPLEMENTATION GAP',
            'MISSING', 'EXTERNAL QUALIFICATION REQUIRED', 'OUT OF SCOPE')
ids = set()
sections = {}
counts = Counter()
section = ''
references = set()
introductions = {9, 121, 173, 182, 319, 354, 373, 382, 418, 485, 555}
for line in ledger:
    if line.startswith('## '):
        section = line[3:]
    if not re.match(r'^\| (?:\[\d+-\d+\]|C-\d+ )', line):
        continue
    fields = line.strip('|').split(' | ')
    assert len(fields) == 4, line
    original, implementation, evidence, status = [field.strip() for field in fields]
    key = re.match(r'\[?([\dC]+-\d+)', original)[1]
    assert key not in ids, key
    ids.add(key)
    if not key.startswith('C-'):
        number = int(key.split('-')[1])
        expected = re.sub(r'^(?:- |\d+\. |> )', '', source[number - 1].strip())
        assert original == f'[{key}](../product/FEATURES.md#L{number}) {expected}', key
        references.add(number)
    assert implementation and evidence, key
    label = status.split('.')[0]
    assert label in statuses, (key, label)
    counts[label] += 1
    sections.setdefault(section, Counter())[label] += 1

for number, line in enumerate(source, 1):
    if line.strip() and not line.startswith(('#', '**')) and line != '>':
        assert number in references or number in introductions, (number, line)
for number in introductions:
    assert any(f'[{number}](../product/FEATURES.md#L{number})' in line for line in ledger), number
assert sum(name[:1].isdigit() for name in sections) == 20
assert {key for key in ids if key.startswith('C-')} == {f'C-{i:02}' for i in range(1, 11)}
assert all(f'| {status} | {counts[status]} |' in ledger for status in statuses)
print('| Section | Verified | Verification gap | Partial | Missing | External | Out of scope |')
print('| --- | ---: | ---: | ---: | ---: | ---: | ---: |')
for name, result in [*sections.items(), ('Total', counts)]:
    print('|', name, '|', ' | '.join(str(result[label]) for label in statuses), '|')
