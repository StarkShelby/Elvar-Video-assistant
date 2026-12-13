"""Bounded, sequential transcript summarization."""
import os
from dotenv import load_dotenv
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_text_splitters import RecursiveCharacterTextSplitter
from core.llm_utils import get_llm, invoke_with_retry

load_dotenv()
CHUNK_SIZE = max(3000, int(os.getenv("SUMMARY_CHUNK_SIZE", "10000")))
CHUNK_OVERLAP = max(0, int(os.getenv("SUMMARY_CHUNK_OVERLAP", "300")))

def split_transcript(transcript: str) -> list[str]:
    if not transcript or not transcript.strip():
        raise ValueError("A non-empty transcript is required.")
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE, chunk_overlap=min(CHUNK_OVERLAP, CHUNK_SIZE // 5),
        separators=["\n\n", "\n", ". ", " ", ""])
    return splitter.split_text(transcript)

def generate_title(transcript: str) -> str:
    if not transcript or not transcript.strip():
        raise ValueError("A non-empty transcript is required.")
    prompt = ChatPromptTemplate.from_messages([
        ("system", "Create a descriptive title of at most 8 words. Return only the title; do not invent details."),
        ("human", "Transcript excerpt:\n{text}")])
    chain = prompt | get_llm(temperature=.2, max_tokens=80) | StrOutputParser()
    title = invoke_with_retry(chain, {"text": transcript[:5000]}, "Title generation")
    title = title.strip().strip('"')
    if title and title.lower() not in {"untitled", "untitled video"}:
        return title[:120]
    excerpt = " ".join(transcript.strip().split())
    fallback = excerpt[:120]
    return fallback.rsplit(" ", 1)[0] if len(excerpt) > 120 and " " in fallback else fallback

def summarize(transcript: str) -> str:
    chunks = split_transcript(transcript)
    llm = get_llm(temperature=.2, max_tokens=500)
    map_prompt = ChatPromptTemplate.from_messages([
        ("system", "Summarize this transcript segment in concise factual bullets. Preserve names, decisions, dates and important details. Do not add facts."),
        ("human", "{text}")])
    map_chain = map_prompt | llm | StrOutputParser()
    partials = []
    for i, chunk in enumerate(chunks, 1):
        print(f"Summarizing transcript segment {i}/{len(chunks)}")
        partials.append(invoke_with_retry(map_chain, {"text": chunk}, f"Summary segment {i}"))
    combined = "\n\n".join(x for x in partials if x)
    if len(combined) > 24000:
        pieces = RecursiveCharacterTextSplitter(chunk_size=12000, chunk_overlap=200).split_text(combined)
        combined = "\n\n".join(invoke_with_retry(
            map_chain, {"text": p}, f"Summary consolidation {i}")
            for i, p in enumerate(pieces, 1))
    reduce_prompt = ChatPromptTemplate.from_messages([
        ("system", "Combine these partial summaries into one concise executive summary with clear headings and bullets. Preserve facts; do not invent details."),
        ("human", "{text}")])
    reduce_chain = reduce_prompt | get_llm(temperature=.2, max_tokens=1000) | StrOutputParser()
    return invoke_with_retry(reduce_chain, {"text": combined[:24000]}, "Final summary")
