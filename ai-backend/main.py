from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from ranger.assistant import ask_ranger_assistant, clear_assistant_cache
from ranger.retrieval import clear_retrieval_cache

app = FastAPI(title="EcoSentry AI Ranger Assistant")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://ecosentry-topaz.vercel.app",
    ],
    allow_origin_regex=r"https://ecosentry.*\.vercel\.app|http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    conversation_id: str | None = None
    history: list[ChatMessage] = []


@app.get("/api/health")
def health():
    return {"status": "running"}


@app.post("/api/cache/invalidate")
def invalidate_cache():
    clear_retrieval_cache()
    clear_assistant_cache()
    return {"status": "cache_cleared"}


@app.post("/api/assistant/chat")
def chat(request: ChatRequest):
    try:
        history_dicts = [m.model_dump() for m in request.history]
        result = ask_ranger_assistant(
            message=request.message,
            history=history_dicts,
        )
        return {
            "reply": result["reply"],
            "incident_ids": result.get("incident_ids", []),
            "conversation_id": request.conversation_id,
            "status": "success",
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc