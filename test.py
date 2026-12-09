from utils.supadata_client import fetch_youtube_transcript

source = "https://www.youtube.com/watch?v=GeVCpohRU8Y"

transcript, duration_seconds = fetch_youtube_transcript(source)
print(f"Duration: {duration_seconds}")
print(transcript)