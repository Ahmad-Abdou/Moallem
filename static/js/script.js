const messages = document.getElementById("messages");
const text = document.getElementById("text");
const send = document.getElementById("send");

function addMessage(message, isUser) {

    const div = document.createElement("div");

    div.className = "message " + (isUser ? "user" : "bot");

    div.innerHTML = `
        <div class="avatar">
            ${isUser ? "You" : "AI"}
        </div>

        <div class="bubble">
            ${message}
        </div>
    `;

    messages.appendChild(div);

    messages.scrollTop = messages.scrollHeight;
}

function sendMessage() {

    const value = text.value.trim();

    if (!value) return;

    addMessage(value, true);

    text.value = "";

    // Replace this with your Flask fetch() request
    setTimeout(() => {
        addMessage("This is a placeholder AI response.", false);
    }, 700);
}

send.addEventListener("click", sendMessage);

text.addEventListener("keydown", function (e) {

    if (e.key === "Enter" && !e.shiftKey) {

        e.preventDefault();
        sendMessage();

    }

});