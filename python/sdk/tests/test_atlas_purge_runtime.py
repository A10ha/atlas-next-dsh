"""两个 SDK 读取同一 Purge 录制的用户命令、模式事件和模型权限。"""

from __future__ import annotations

import json
import re
from pathlib import Path

from deepseek_harness import RunResult
from test_commands_runtime import (
    _Completion, _SESSION_ID, _assert_request_permission, _command_pair,
    _native_result, _of_type, _read_events, _request_texts, _runtime,
)

_SCENARIO = Path(__file__).resolve().parents[3] / "snapshots/sdk/atlas-purge"
_GUIDANCE = "Purge 工作模式已由用户明确开启"


def test_purge_matches_typescript_recording_without_calling_a_paid_provider(tmp_path: Path) -> None:
    candidates = []
    for path in _SCENARIO.glob("session*.jsonl"):
        match = re.fullmatch(r"session(?:\.v(\d+))?\.jsonl", path.name)
        if match is not None:
            candidates.append((int(match[1] or 0), path))
    assert candidates, "record the authored atlas-purge SDK scenario first"
    recorded = [json.loads(line) for line in max(candidates)[1].read_text(encoding="utf-8").splitlines()][1:]
    inputs = []
    for event in recorded:
        if event["type"] == "command/run":
            inputs.append("/" + event["data"]["name"] + event["data"].get("args", ""))
        elif event["type"] == "user/message" and event["data"]["source"]["kind"] == "user":
            inputs.append("".join(block["text"] for block in event["data"]["content"] if block["type"] == "text"))
    assert len(inputs) == 5
    expected = [event["data"] for event in _of_type(recorded, "atlas-purge/state")]
    observed = []
    commands = []
    with _runtime(tmp_path, [_Completion("Purge policy checked.") for _ in range(3)],
                  capture_patch=_SCENARIO / "runtime.cordis.yml", initial_permission="read-only") as runtime:
        session = runtime.harness.start_session(_SESSION_ID)
        for text in inputs:
            result = runtime.call(session.run, text)
            assert isinstance(result, RunResult) and result.finish_reason == "completed"
            if text.startswith("/"):
                execution = _native_result(result)
                assert execution.result.kind == "success", execution.result.text
                commands.append(execution)
                observed.extend(event["data"] for event in _of_type(result.events, "atlas-purge/state"))
                assert not _of_type(result.events, "turn/start")
            else:
                assert result.final_response == "Purge policy checked."
        requests = runtime.model.captured()
        assert len(requests) == 3
        for index, request in enumerate(requests):
            active = index == 1
            _assert_request_permission(request, "danger-full-access" if active else "read-only", "never" if active else "ask")
            context = [text for text in _request_texts(request) if text.startswith("Current runtime context.")]
            assert (_GUIDANCE in context[-1]) is active
        assert observed == expected
    events = _read_events(runtime.logs)
    assert [event["data"] for event in _of_type(events, "atlas-purge/state")] == expected
    for execution in commands:
        _command_pair(events, execution, "purge")
    assert [event["data"]["mode"] for event in _of_type(events, "sandbox/mode")] == [
        "read-only", "danger-full-access", "read-only",
    ]
    with _runtime(tmp_path, [_Completion("Restored Purge policy checked.")],
                  capture_patch=_SCENARIO / "runtime.cordis.yml", initial_permission="danger-full-access") as resumed:
        session = resumed.call(resumed.harness.resume_session, _SESSION_ID)
        status = resumed.call(session.run, "/purge status")
        assert isinstance(status, RunResult) and status.finish_reason == "completed"
        assert "Purge 已关闭" in status.final_response
        result = resumed.call(session.run, "Check the restored policy after restarting the runtime.")
        assert isinstance(result, RunResult) and result.final_response == "Restored Purge policy checked."
        [request] = resumed.model.captured()
        _assert_request_permission(request, "read-only", "ask")
        contexts = [text for text in _request_texts(request) if text.startswith("Current runtime context.")]
        assert _GUIDANCE not in contexts[-1]
    assert [event["data"] for event in _of_type(_read_events(resumed.logs), "atlas-purge/state")] == expected
