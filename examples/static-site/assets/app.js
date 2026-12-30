const button = document.getElementById('message');
const output = document.getElementById('output');

button.addEventListener('click', () => {
    output.textContent = 'Hello from the static folder site!';
});
