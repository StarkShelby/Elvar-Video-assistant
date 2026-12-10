
"""Session-isolated Chroma vector stores using FastEmbed ONNX embeddings."""

import os
import re
import threading
from functools import lru_cache
from pathlib import Path

from langchain_chroma import Chroma
from langchain_core.documents import Document
from langchain_community.embeddings.fastembed import FastEmbedEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter


CHROMA_DIR = os.getenv("CHROMA_DIR", "vector_store")
CHROMA_NAME = "meeting_transcript"

# Multilingual model for English and Hindi/Hinglish transcripts.
EMBEDDING_MODEL = os.getenv(
    "EMBEDDING_MODEL",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)

BATCH_SIZE = max(1, int(os.getenv("EMBEDDING_BATCH_SIZE", "8")))
CHUNK_SIZE = max(200, int(os.getenv("RAG_CHUNK_SIZE", "700")))
CHUNK_OVERLAP = max(0, int(os.getenv("RAG_CHUNK_OVERLAP", "80")))

_model_lock = threading.Lock()


@lru_cache(maxsize=1)
def get_embeddings():
    """Load and cache one FastEmbed model per process."""
    with _model_lock:
        print(f"Loading FastEmbed model: {EMBEDDING_MODEL}")

        embeddings = FastEmbedEmbeddings(
            model_name=EMBEDDING_MODEL,
            batch_size=BATCH_SIZE,
            parallel=1,
        )

        # Run a small initialization check before processing a full transcript.
        test_vector = embeddings.embed_query("ELVAR embedding initialization test")

        if not test_vector:
            raise RuntimeError("FastEmbed returned an empty embedding.")

        print(
            f"FastEmbed model loaded successfully. "
            f"Embedding dimensions: {len(test_vector)}"
        )

        return embeddings


def _collection(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", name)[:60]

    if len(cleaned) < 3:
        raise ValueError("Invalid Chroma collection name.")

    return cleaned


def _splitter():
    return RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE,
        chunk_overlap=min(CHUNK_OVERLAP, CHUNK_SIZE // 4),
        separators=["\n\n", "\n", ". ", " ", ""],
    )


def build_vector_store(
    transcript: str,
    collection_name: str = CHROMA_NAME,
) -> Chroma:
    """Split transcript and store its embeddings in ChromaDB."""

    if not transcript or not transcript.strip():
        raise ValueError("Cannot embed an empty transcript.")

    name = _collection(collection_name)

    chunks = _splitter().split_text(transcript)

    if not chunks:
        raise RuntimeError("Transcript splitting produced no chunks.")

    Path(CHROMA_DIR).mkdir(parents=True, exist_ok=True)

    embeddings = get_embeddings()

    store = Chroma(
        collection_name=name,
        embedding_function=embeddings,
        persist_directory=CHROMA_DIR,
    )

    total = len(chunks)

    print(
        f"Embedding {total} transcript chunks "
        f"into Chroma collection {name}."
    )

    for start in range(0, total, BATCH_SIZE):
        batch = chunks[start:start + BATCH_SIZE]

        docs = [
            Document(
                page_content=chunk,
                metadata={
                    "chunk_index": start + i,
                    "collection": name,
                },
            )
            for i, chunk in enumerate(batch)
        ]

        store.add_documents(docs)

        print(
            f"Embedded {min(start + len(batch), total)}/{total} chunks."
        )

    print(f"Vector store successfully created: {name}")

    return store


def load_vector_store(
    collection_name: str = CHROMA_NAME,
) -> Chroma:
    """Load an existing session-specific Chroma collection."""

    Path(CHROMA_DIR).mkdir(parents=True, exist_ok=True)

    return Chroma(
        collection_name=_collection(collection_name),
        persist_directory=CHROMA_DIR,
        embedding_function=get_embeddings(),
    )


def get_retriever(vector_store: Chroma, k: int = 4):
    return vector_store.as_retriever(
        search_type="similarity",
        search_kwargs={"k": max(1, min(int(k), 10))},
    )
