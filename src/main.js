import './style.css';
import { ACTIVITIES, STATUS_LABEL } from './activities.js';

const app = document.querySelector('#app');

function render() {
  const items = ACTIVITIES.map(
    (a) => `
      <li class="card">
        <div>
          <strong>${a.name}</strong>
          <span class="meta">${a.input}</span>
        </div>
        <span class="badge ${a.status}">${STATUS_LABEL[a.status]}</span>
      </li>`
  ).join('');

  app.innerHTML = `
    <main class="wrap">
      <h1>AUDHAT 웹</h1>
      <p class="note">
        모든 기록은 이 브라우저 안에서만 처리되며 서버로 전송되지 않습니다.
      </p>
      <ul class="list">${items}</ul>
    </main>`;
}

render();
