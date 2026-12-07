import whisper
import os

WHISPER_MODEL = os.getenv("WHISPER_MODEL","small")
_model = None

def load_model():
    global _model
    if _model is None:
        print(f"Model Loadin.....")
        _model =whisper.load_model(WHISPER_MODEL)
        print("whisper model loaded successfully")
    return _model


def transcribe_chunk(chunk_path: str, language: str = "english") -> str:
    model = load_model()

    whisper_language = "en" if language.lower() == "english" else "hi"

    result = model.transcribe(
        chunk_path,
        task="transcribe",
        language=whisper_language
    )

    return result["text"]


def transcribe_all(chunks: list, language: str = "english") -> str:
    full_transcribe = ""

    for i, chunk in enumerate(chunks):
        print(f"Transcribing chunk {i + 1}/{len(chunks)}")

        text = transcribe_chunk(chunk, language=language)
        full_transcribe += text + " "

    print("Transcription completed")
    return full_transcribe.strip()
