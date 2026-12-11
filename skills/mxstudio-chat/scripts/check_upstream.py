#!/usr/bin/env python3
"""核对 Chat 版制作资产与主仓库的已提交版本。只读，不依赖网络。"""

import argparse
from pathlib import Path
import subprocess
import sys


PR37 = "adccd521420f367105cd1dcb342a6ed3bbb0db00"
TRANSFORMER = "03ec4df77c4769b2a53612e21698d9558021c907"
SKILL = Path(__file__).resolve().parents[1]

# 每组为（主仓库目录，Chat Skill 目录，同名文件列表）。
PR37_GROUPS = [
    ("console/public/motion/scene", "examples/inference-scenes",
     "core.js index.html runtime-settings.js scene.js timeline.js xixi-sans.woff FONT-LICENSE.txt"),
    ("console/scripts/motion-scene", "runtime/motion/motion-scene",
     "index.html player.js runtime.js CAPTIONS-FONT-LICENSE.txt"),
    ("skills/animate-character", "runtime/motion/character", "library.js manifest.json motions.js"),
    ("skills/animate-character/assets", "xixi",
     "approval.webp caution.webp curious.webp emphasis.webp encouraging.webp explaining.webp "
     "farewell.webp inspiration.webp laughing.webp mistake.webp puzzled.webp thinking.webp"),
    ("skills/select-course-topics/scripts", "scripts", "transcribe-course.py"),
    ("skills/write-narration-storyboard/references", "references", "technical-review.md"),
    ("skills/sync-narration-audio", "voice", "catalog.json"),
    ("skills/sync-narration-audio/scripts", "voice/scripts", "timing.py worker.py"),
    ("skills/sync-narration-audio/assets/qinghe", "voice/assets/qinghe", "reference.txt reference.flac"),
    ("docs/examples", "examples", "article.md brief.md"),
    ("docs", "examples", "example-course.md"),
]
STYLE_IMAGES = [
    ("console/public/motion/style-examples/a_t4.00.png", "examples/style-blueprint.png"),
    ("console/public/motion/style-examples/b_t4.00.png", "examples/style-illustration.png"),
    ("console/public/motion/style-examples/c_t4.00.png", "examples/style-editorial.png"),
]
HISTORIC_GROUPS = [
    (".agents/skills/mx-studio/examples/transformer-v3", "examples/transformer-v3",
     "scene.js timeline.js storyboard.md"),
    (".agents/skills/xixi-motion", "examples/transformer-v3", "actor.js atlas.json"),
    (".agents/skills/xixi-motion/assets", "examples/transformer-v3/assets",
     "xixi-classroom.png xixi-expression.png xixi-teacher.png"),
    (".agents/skills/voice-sync", "examples/transformer-v3", "timing.js sample-script.json"),
]

# 这些来源含有按 Chat 流程改写的内容。新增、改名、删除也应提示维护者。
REVIEW_SOURCES = [
    "SKILL.md", "docs/workflow.md", "docs/deliverables.md", "docs/templates", "docs/examples",
    ":(glob)skills/*/SKILL.md", ":(glob)skills/*/references/*.md",
    "skills/animate-character/README.md", "skills/animate-explainer-scenes/transformer-storyboard.md",
    "console/scripts/motion-format.md", "console/scripts/stage-runner.mjs",
    "console/scripts/motion-project.mjs", "console/scripts/scene-renderer.mjs",
    "skills/sync-narration-audio/scripts", "console/package-lock.json",
    "console/public/motion/scene", "console/public/motion/style-examples", "skills/animate-character/assets",
]

# 这些交付物已改写成对话版，只检查它们仍随包提供。
CHAT_GUIDES = [
    "templates/episode-brief.md", "templates/style-profile.md", "templates/handoff.md",
    "references/select-course-topics.md", "references/write-narration-storyboard.md",
    "references/produce-course-video.md", "references/scene-direction.md", "references/style-directions.md",
    "references/shot-patterns.md", "references/character-direction.md", "references/motion-timing.md",
    "references/timeline-and-reuse.md", "references/review-and-deliver.md", "references/prepare-publishing-kit.md",
    "references/narration-craft.md", "references/review-content.md", "references/review-video.md",
    "voice/README.md", "examples/decoder-next-token/README.md", "examples/inference-scenes/README.md",
    "examples/transformer-v3/README.md",
]


def git(repo, *args, check=True):
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, check=check)


def commit(repo, ref):
    return git(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}").stdout.decode().strip()


def same_names(groups):
    for source_dir, target_dir, names in groups:
        for name in names.split():
            yield f"{source_dir}/{name}", f"{target_dir}/{name}"


def compare(repo, revision, pairs):
    matches = 0
    total = 0
    for source, dest in pairs:
        total += 1
        original = git(repo, "cat-file", "blob", f"{revision}:{source}", check=False)
        target = SKILL / dest
        if original.returncode:
            print(f"上游文件不可读  {revision[:8]}:{source}")
        elif not target.is_file():
            print(f"Chat 缺少文件  {dest}")
        elif target.read_bytes() != original.stdout:
            print(f"内容有差异  {dest}  ←  {revision[:8]}:{source}")
        else:
            matches += 1
    print(f"{revision[:8]}  逐字节相同 {matches}/{total}")
    return matches == total


def main():
    parser = argparse.ArgumentParser(
        description=__doc__,
        epilog="需包含 PR 37 和历史提交 03ec4df 的本地 Git 仓库。退出码 0 表示通过，"
               "1 表示存在差异或待复核，2 表示环境、版本或文件读取失败。",
    )
    parser.add_argument("source_repo", type=Path, help="工作台主仓库（MXStudio）的本地路径")
    parser.add_argument("--source-ref", default="HEAD", help="主仓库分支或提交，默认 HEAD")
    parser.add_argument("--review-base", default=PR37,
                        help="制作说明上次人工复核后的主仓库提交，默认 PR 37 的 adccd52")
    args = parser.parse_args()
    try:
        source_ref = commit(args.source_repo, args.source_ref)
        historical_ref = commit(args.source_repo, TRANSFORMER)
        base_ref = commit(args.source_repo, args.review_base)
        current_ok = compare(args.source_repo, source_ref, [*same_names(PR37_GROUPS), *STYLE_IMAGES])
        history_ok = compare(args.source_repo, historical_ref, same_names(HISTORIC_GROUPS))
        missing = [name for name in CHAT_GUIDES
                   if not (SKILL / name).is_file() or not (SKILL / name).stat().st_size]
        for name in missing:
            print(f"Chat 指引缺失或为空  {name}")
        print(f"Chat 指引已随包提供 {len(CHAT_GUIDES) - len(missing)}/{len(CHAT_GUIDES)}")
        changed = git(args.source_repo, "diff", "--no-renames", "--name-only", "-z",
                      base_ref, source_ref, "--", *REVIEW_SOURCES).stdout
        for path in changed.split(b"\0"):
            if path:
                print("需人工复核  " + path.decode("utf-8", errors="replace"))
        return int(not current_ok or not history_ok or bool(missing) or bool(changed))
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(errors="replace").strip(), file=sys.stderr)
    except OSError as error:
        print(error, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
