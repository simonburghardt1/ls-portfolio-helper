"""
Macro Dashboard.

GET /api/macro/barometer – pillars with their indicator signals, the Growth × Inflation regime
                           (current + 12-month trail), S&P 500 returns per regime since 1950 and
                           the weekly S&P 500 with the regime in force (services/macro_barometer.py)
"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.services.macro_barometer import get_barometer

router = APIRouter()


@router.get("/api/macro/barometer")
async def macro_barometer(db: Session = Depends(get_db)):
    return await get_barometer(db)
