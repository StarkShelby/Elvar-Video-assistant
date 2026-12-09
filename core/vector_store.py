"""Session-isolated Chroma vector stores with one cached CPU embedding model."""
import os, re, threading
from functools import lru_cache
from pathlib import Path
from langchain_chroma import Chroma
from langchain_core.documents import Document
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter

CHROMA_DIR = os.getenv("CHROMA_DIR", "vector_store")
CHROMA_NAME = "meeting_transcript"
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
BATCH_SIZE = max(1, int(os.getenv("EMBEDDING_BATCH_SIZE", "16")))
CHUNK_SIZE = max(200, int(os.getenv("RAG_CHUNK_SIZE", "700")))
CHUNK_OVERLAP = max(0, int(os.getenv("RAG_CHUNK_OVERLAP", "80")))
_model_lock = threading.Lock()

@lru_cache(maxsize=1)
def get_embeddings():
    with _model_lock:
        print(f"Loading embedding model: {EMBEDDING_MODEL}")
        return HuggingFaceEmbeddings(
            model_name=EMBEDDING_MODEL, model_kwargs={"device": "cpu"},
            encode_kwargs={"normalize_embeddings": True, "batch_size": BATCH_SIZE})

def _collection(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", name)[:60]
    if len(cleaned) < 3:
        raise ValueError("Invalid Chroma collection name.")
    return cleaned

def _splitter():
    return RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE, chunk_overlap=min(CHUNK_OVERLAP, CHUNK_SIZE // 4),
        separators=["\n\n", "\n", ". ", " ", ""])

def build_vector_store(transcript: str, collection_name: str = CHROMA_NAME) -> Chroma:
    if not transcript or not transcript.strip():
        raise ValueError("Cannot embed an empty transcript.")
    name = _collection(collection_name)
    chunks = _splitter().split_text(transcript)
    if not chunks:
        raise RuntimeError("Transcript splitting produced no chunks.")
    store = Chroma(collection_name=name, embedding_function=get_embeddings(),
                   persist_directory=CHROMA_DIR)
    total = len(chunks)
    print(f"Embedding {total} transcript chunks into Chroma collection {name}.")
    for start in range(0, total, BATCH_SIZE):
        batch = chunks[start:start + BATCH_SIZE]
        docs = [Document(page_content=chunk,
                         metadata={"chunk_index": start + i, "collection": name})
                for i, chunk in enumerate(batch)]
        store.add_documents(docs)
        print(f"Embedded {min(start + len(batch), total)}/{total} chunks.")
    return store

def load_vector_store(collection_name: str = CHROMA_NAME) -> Chroma:
    Path(CHROMA_DIR).mkdir(parents=True, exist_ok=True)
    return Chroma(collection_name=_collection(collection_name),
                  persist_directory=CHROMA_DIR, embedding_function=get_embeddings())

def get_retriever(vector_store: Chroma, k: int = 4):
    return vector_store.as_retriever(search_type="similarity",
                                     search_kwargs={"k": max(1, min(int(k), 10))})
