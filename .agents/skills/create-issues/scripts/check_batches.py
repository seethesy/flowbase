"""Validate an issue map on stdin and emit expected fields without contacting Linear."""

from collections import defaultdict, deque
import json
import sys


PRIORITY = {1: 0, 2: 4, 3: 3, 4: 2, 5: 1}


def check_cycles(name, edges):
    """Check the graph iteratively, including batches with many active members."""
    pending = defaultdict(int)
    outgoing = defaultdict(list)
    for source, target in edges:
        pending[source] += 0
        pending[target] += 1
        outgoing[source].append(target)
    ready = deque(item for item, count in pending.items() if count == 0)
    while ready:
        for target in outgoing[ready.popleft()]:
            pending[target] -= 1
            if pending[target] == 0:
                ready.append(target)
    if any(pending.values()):
        raise ValueError(f"cycle in {name} graph")


def check_batches(data):
    issues = data["issues"]
    ratings = data["complexity"]
    requires = data["requires"]
    if not all(isinstance(value, dict) for value in (issues, ratings, requires)):
        raise ValueError("issues, complexity and requires must be objects")
    members = defaultdict(list)
    priority = {}
    for issue, batch in issues.items():
        if not issue.strip() or not isinstance(batch, str) or not batch.strip():
            raise ValueError("every issue needs a name and one batch")
        rating = ratings.get(batch)
        if type(rating) is not int or rating not in PRIORITY:
            raise ValueError(f"{batch} needs integer complexity 1 to 5")
        members[batch].append(issue)
        priority[issue] = PRIORITY[rating]

    internal, direct, batches, blocks = set(), set(), set(), set()
    for consumer, sources in requires.items():
        if consumer not in issues or not isinstance(sources, list):
            raise ValueError(f"unknown consumer or invalid sources for {consumer}")
        for source in sources:
            if not isinstance(source, str) or source not in issues:
                raise ValueError(f"unknown supplier for {consumer}")
            direct.add((source, consumer))
            source_batch, target_batch = issues[source], issues[consumer]
            if source_batch == target_batch:
                internal.add((source, consumer))
            else:
                batches.add((source_batch, target_batch))
                blocks.update((source, member) for member in members[target_batch])

    check_cycles("issue", direct)
    check_cycles("batch", batches)
    check_cycles("expanded", internal | blocks)
    return {"priority": priority, "blocks": sorted(blocks), "text_only": sorted(internal)}


if __name__ == "__main__":
    try:
        print(json.dumps(check_batches(json.load(sys.stdin)), indent=2))
    except (KeyError, ValueError, TypeError) as error:
        sys.exit(f"Cannot validate batch data: {error}")
