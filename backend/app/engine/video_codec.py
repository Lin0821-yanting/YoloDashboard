"""Shared MP4 video encoding helpers producing browser-playable H.264 (avc1) files."""
from pathlib import Path
import shutil
import subprocess
from typing import Any, List, Optional

import cv2


def _resolve_ffmpeg_exe() -> Optional[str]:
    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return exe
    except Exception:
        pass
    return shutil.which("ffmpeg")


def transcode_to_h264(raw_mp4: Path, out_mp4: Path) -> Path:
    """Transcode a temporary OpenCV mp4v file into browser-playable H.264 +yuv420p MP4."""
    exe = _resolve_ffmpeg_exe()
    if not exe or not raw_mp4.exists() or raw_mp4.stat().st_size == 0:
        if raw_mp4 != out_mp4 and raw_mp4.exists():
            shutil.move(str(raw_mp4), str(out_mp4))
        return out_mp4

    tmp_h264 = out_mp4.with_name(f"{out_mp4.stem}.h264tmp{out_mp4.suffix}")
    cmd = [
        exe,
        "-y",
        "-i",
        str(raw_mp4),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        str(tmp_h264),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if proc.returncode == 0 and tmp_h264.exists() and tmp_h264.stat().st_size > 0:
        shutil.move(str(tmp_h264), str(out_mp4))
        raw_mp4.unlink(missing_ok=True)
        return out_mp4

    tmp_h264.unlink(missing_ok=True)
    if raw_mp4 != out_mp4 and raw_mp4.exists():
        shutil.move(str(raw_mp4), str(out_mp4))
    return out_mp4


def write_frames_h264(frames: List[Any], out_path: Path, fps: float) -> Optional[str]:
    """Write BGR numpy frames to H.264 MP4 when FFmpeg is available, else mp4v fallback."""
    if not frames:
        return None
    h, w = frames[0].shape[:2]
    safe_fps = max(1.0, min(60.0, float(fps)))
    raw_tmp = out_path.with_name(f"{out_path.stem}.rawtmp{out_path.suffix}")
    writer = cv2.VideoWriter(str(raw_tmp), cv2.VideoWriter_fourcc(*"mp4v"), safe_fps, (w, h))
    try:
        for fr in frames:
            writer.write(fr)
    finally:
        writer.release()
    transcode_to_h264(raw_tmp, out_path)
    return str(out_path)
