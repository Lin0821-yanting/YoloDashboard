import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.database import get_run
from app.engine.quick_video import quick_video_manager
from app.engine.runner import run_manager

router = APIRouter(tags=["ws"])


@router.websocket("/ws/live/{run_id}")
async def ws_live_run(websocket: WebSocket, run_id: str):
    await websocket.accept()
    session = run_manager.get_session(run_id)
    if not session:
        run_rec = get_run(run_id)
        if run_rec:
            summary = run_rec.get("summary") or {}
            await websocket.send_json(
                {
                    "type": "run_status",
                    "run_id": run_id,
                    "status": run_rec["status"],
                    "video_count": summary.get("video_count", 0),
                    "total_alerts": summary.get("total_alerts", 0),
                }
            )
        else:
            await websocket.send_json({"type": "error", "message": "Run session is not active"})
        await websocket.close()
        return

    loop = asyncio.get_running_loop()
    queue = session.subscribe(loop)

    async def sender_loop():
        try:
            while True:
                msg = await queue.get()
                await websocket.send_json(msg)
        except Exception:
            pass

    sender_task = asyncio.create_task(sender_loop())
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                cmd = json.loads(raw)
            except json.JSONDecodeError:
                continue
            action = cmd.get("action")
            if action == "pause":
                session.pause()
            elif action == "resume":
                session.resume()
            elif action == "stop":
                session.stop()
            elif action == "step":
                session.step(delta=int(cmd.get("delta", 1)))
            elif action == "set_speed":
                session.set_speed(rate=float(cmd.get("rate", 1.0)))
            elif action == "update_params":
                rid = cmd.get("rule") or cmd.get("rule_id")
                params = cmd.get("params") or {}
                if rid:
                    session.update_rule_params(rid, params)
            elif action == "update_rois":
                rois = cmd.get("rois")
                if isinstance(rois, list):
                    session.update_rois(rois)
            elif action == "reload_rules":
                res = session.reload_rules()
                await websocket.send_json({"type": "rules_reloaded", "result": res})
    except WebSocketDisconnect:
        pass
    finally:
        sender_task.cancel()
        session.unsubscribe(loop, queue)


@router.websocket("/ws/quick-video/{session_id}")
async def ws_quick_video(websocket: WebSocket, session_id: str):
    await websocket.accept()
    session = quick_video_manager.get(session_id)
    if not session:
        await websocket.send_json({"type": "error", "message": "Quick video session not found"})
        await websocket.close()
        return

    loop = asyncio.get_running_loop()
    queue = session.subscribe(loop)

    async def sender_loop():
        try:
            while True:
                msg = await queue.get()
                await websocket.send_json(msg)
        except Exception:
            pass

    sender_task = asyncio.create_task(sender_loop())
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                cmd = json.loads(raw)
            except json.JSONDecodeError:
                continue
            action = cmd.get("action")
            if action == "pause":
                session.pause()
            elif action == "resume":
                session.resume()
            elif action == "stop":
                session.stop()
            elif action == "step":
                session.step(delta=int(cmd.get("delta", 1)))
            elif action == "set_speed":
                session.set_speed(rate=float(cmd.get("rate", 1.0)))
            elif action == "update_config":
                session.update_config(
                    ops=cmd.get("ops"),
                    conf=cmd.get("conf"),
                    iou=cmd.get("iou"),
                    imgsz=cmd.get("imgsz"),
                )
    except WebSocketDisconnect:
        pass
    finally:
        sender_task.cancel()
        session.unsubscribe(loop, queue)
