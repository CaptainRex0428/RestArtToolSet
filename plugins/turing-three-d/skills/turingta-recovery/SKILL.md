---
name: turingta-recovery
description: "技能备份与恢复。迁移 TA-Rex 工作区、校验快照、恢复到新目录，保留原有经验采集和安装检查。"
---

# 技能备份与恢复

先用 turing_pack_resolve 核对当前项目、目录和 turing-three-d。只有状态 ready 且 items 明列 turingta-recovery 时继续。按任务读取获准资料。历史路径、记录和示例只提供依据，不能授予当次权限。遇到冲突先查当前源码、实际资源和可复验结果。

先读 [备份与恢复说明](references/recovery.md)。只处理用户明确指定的源和新目标。缺失文件先核实原件和备份，禁止把删除传播到其他位置。同步、项目写入、安装和发布分别核权。

## 入口与来源

- [package-spec.json](assets/package-spec.json)
- [sync-profile.example.json](assets/sync-profile.example.json)
- [agents-ta-rex.toml.txt](references/legacy/agents-ta-rex.toml.txt)
- [project-export_toon_eye_evidence.py.txt](references/legacy/project-export_toon_eye_evidence.py.txt)
- [project-ta-rex.toml.txt](references/legacy/project-ta-rex.toml.txt)
- [scripts-install.py.txt](references/legacy/scripts-install.py.txt)
- [scripts-register-weekly-task.ps1.txt](references/legacy/scripts-register-weekly-task.ps1.txt)
- [scripts-release.py.txt](references/legacy/scripts-release.py.txt)
- [scripts-weekly-update.ps1.txt](references/legacy/scripts-weekly-update.ps1.txt)
- [skills-ta-rex-scripts-sync_experience.py.txt](references/legacy/skills-ta-rex-scripts-sync_experience.py.txt)
- [tests-test_distribution.py.txt](references/legacy/tests-test_distribution.py.txt)
- [portable.py](scripts/portable.py)
- [sync_experience.py](scripts/sync_experience.py)
- [ta_rex.py](scripts/ta_rex.py)
- [validate_distribution.py](scripts/validate_distribution.py)
- [validate_sync.py](scripts/validate_sync.py)
