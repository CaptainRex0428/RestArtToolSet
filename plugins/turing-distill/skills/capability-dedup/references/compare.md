# Decide whether to share

Pass both exact entries to distill_inspect with projectId and root. Read groups, files, links and issues. Compare behavior on the same input, dependency versions, role boundaries and project assumptions. Compare the emitted output and side effects, including any approval step.

Keep name-conflict and different-dependencies separate. Project-only, external and unknown items retain their current source. A shared verdict is a technical candidate, not permission to merge. When the graph reports truncation, inspect smaller groups.

Before recommending adaptation, use [the equivalence table](equivalence.md). A legitimate difference belongs in a named variant or local override.

跨项目去重时，按照包根 README 的例子运行 node analysis.mjs，选择 compare。先逐项目核准输入。对照共同步骤和差异分组，保留每个项目的入口、权限和副作用。
