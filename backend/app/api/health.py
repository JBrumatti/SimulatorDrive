from fastapi import APIRouter

from ..config import ROBOT_MODE

router = APIRouter()


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "robotMode": ROBOT_MODE}
