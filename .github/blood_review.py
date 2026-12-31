import re
import subprocess
import sys
import tomllib

REVIEW = ".github/blood-review.toml"
UPSTREAM = "https://github.com/anomalyco/blood"


def git(*args):
    return subprocess.check_output(["git", *args], text=True)


def pins(read):
    compiler = tomllib.loads(read("mise.toml"))["tools"]["github:anomalyco/blood"]
    skill = "v" + read(".agents/skills/blood/.version").strip()
    if compiler != skill or not re.fullmatch(r"v\d+\.\d+\.\d+", compiler):
        raise ValueError("Pin an exact Blood version and run tools/sync-blood-skill")
    result = {"compiler": compiler}
    for block in re.findall(r"\bLockedDep\s*\{([^{}]*)\}", read("package.lock")):
        fields = dict(re.findall(r'(\w+)\s*:\s*"([^"]*)"', block))
        name = fields.pop("name")
        if name in result or not re.fullmatch("[a-f0-9]{40}", fields["commit"]):
            raise ValueError(f"Invalid or duplicate locked package {name}")
        result[name] = fields
    if "http" not in result:
        raise ValueError("Expected locked Blood HTTP package")
    return result


def changes(old, new):
    for name in sorted(old.keys() | new.keys()):
        before, after = old.get(name), new.get(name)
        if before == after:
            continue
        if name == "compiler":
            yield name, [before, after]
        elif before and after and before["commit"] == after["commit"]:
            for key in sorted(before.keys() | after.keys()):
                if before.get(key) != after.get(key):
                    yield f"{name}:{key}", [before.get(key, "-"), after.get(key, "-")]
        else:
            yield name, [pin["commit"] if pin else "-" for pin in (before, after)]


def detail(value):
    return (isinstance(value, str) and len(value.split()) >= 4
            and not re.search(r"(?i)\b(todo|tbd|fixme|placeholder|later|unknown|xxx|n/a)\b|\.\.\.|<.*?>", value))


def validate(expected, review, previous):
    entries = review.get("pins", {})
    if {name: row["range"] for name, row in entries.items()} != expected:
        raise ValueError(f"Set [pins.*] ranges in {REVIEW} to {expected}")
    sources = review["sources"]
    if not isinstance(sources, list) or not sources or not all(
        re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+/(compare|commit|releases/tag|blob|tree)/\S+", url)
        for url in sources
    ):
        raise ValueError("Provide upstream release or source links")
    if "compiler" in expected:
        start, end = expected["compiler"]
        prefix, patch = start.rsplit(".", 1)
        releases = [end]
        if end.startswith(prefix + "."):
            releases += [f"{prefix}.{i}" for i in range(int(patch) + 1, int(end.split(".")[-1]))]
        for release in releases:
            if f"{UPSTREAM}/releases/tag/{release}" not in sources:
                raise ValueError(f"Include release notes for {release}")
    for before, after in expected.values():
        commits = [value for value in (before, after) if re.fullmatch("[a-f0-9]{40}", value)]
        if commits and not any(all(sha in url for sha in commits) for url in sources):
            raise ValueError(f"Link the upstream comparison or source for {commits}")
    for field in ("features", "workarounds", "proof"):
        if not detail(review[field]):
            raise ValueError(f"Explain {field} in {REVIEW}")
    for name, row in entries.items():
        if row == previous.get("pins", {}).get(name):
            raise ValueError(f"Refresh the stale review for {name}")
        if row["decision"] not in ("adopt", "skip", "defer") or not detail(row["reason"]):
            raise ValueError(f"Explain why to adopt, skip or defer changes in {name}")
        if row["decision"] == "defer" and not re.fullmatch(r"#[1-9]\d*", row.get("issue", "")):
            raise ValueError(f"Link a local follow-up issue for {name}")


def check(base, head):
    def read(ref):
        return lambda path: git("show", f"{ref}:{path}")

    expected = dict(changes(pins(read(base)), pins(read(head))))
    if not expected:
        return
    if not git("ls-tree", head, "--", REVIEW) or not git("diff", "--name-only", base, head, "--", REVIEW):
        raise ValueError(f"Add {REVIEW} for {expected}")
    previous = tomllib.loads(read(base)(REVIEW)) if git("ls-tree", base, "--", REVIEW) else {}
    validate(expected, tomllib.loads(read(head)(REVIEW)), previous)


if __name__ == "__main__":
    try:
        check(*sys.argv[1:])
    except (ValueError, KeyError, TypeError) as error:
        sys.exit(f"Blood upgrade review failed in {REVIEW}: {error}")
