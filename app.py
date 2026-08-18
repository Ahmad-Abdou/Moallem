from flask import Flask, render_template, jsonify, request,  Response, stream_with_context
import requests
import json

app = Flask("__name__")
# load_dotenv()
# # GROQ API
# client = OpenAI(
#     api_key=os.environ.get("GROQ_API_KEY"),
#     base_url="https://api.groq.com/openai/v1",
# )
# model = ['openai/gpt-oss-20b']


OLLAMA_URL = "http://localhost:11434/api/chat"
MODEL_NAME = "qwen2.5:7b-instruct"

@app.route('/')
def main():
    return render_template('main.html')

@app.route("/api/chat", methods=["POST"])
def chat():
    user_input = request.json.get("prompt", "")

    payload = {
        "model": MODEL_NAME,
        "messages": [
            {"role": "user", "content": user_input}
        ],
        "stream": True
    }

    def generate():
        with requests.post(OLLAMA_URL, json=payload, stream=True, timeout=120) as r:
            for line in r.iter_lines():
                if line:
                    chunk = json.loads(line)
                    content = chunk.get("message", {}).get("content", "")
                    if content:
                        yield content
                    if chunk.get("done"):
                        break

    return Response(stream_with_context(generate()), mimetype="text/plain")


if __name__ == "__main__":
    app.run(debug= True)