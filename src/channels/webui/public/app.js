(function() {
  'use strict';

  const chatContainer = document.getElementById('chatContainer');
  const messagesEl = document.getElementById('messages');
  const emptyState = document.getElementById('emptyState');
  const inputField = document.getElementById('inputField');
  const sendBtn = document.getElementById('sendBtn');
  const sidebar = document.getElementById('sidebar');
  const sidebarToggle = document.getElementById('sidebarToggle');
  const mainContent = document.getElementById('mainContent');
  const chatList = document.getElementById('chatList');
  const newChatBtn = document.getElementById('newChatBtn');
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');

  let ws = null;
  let history = [];
  let pendingApproval = false;
  let isStreaming = false;
  let reconnectTimer = null;
  let sidebarOpen = false;

  function setStatus(online, text) {
    statusDot.className = 'status-dot ' + (online ? 'online' : 'connecting');
    statusText.textContent = text || (online ? 'Online' : 'Connecting...');
  }

  function getSessionId() {
    let sid = localStorage.getItem('autark_session');
    if (!sid) {
      sid = Math.random().toString(36).slice(2, 10);
      localStorage.setItem('autark_session', sid);
    }
    return sid;
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function parseMarkdown(text) {
    let html = escapeHtml(text);

    const codeBlockRegex = /```(\w*)\n?([\s\S]*?)```/g;
    html = html.replace(codeBlockRegex, (match, lang, code) => {
      return `<pre><code class="lang-${lang}">${code.trim()}</code></pre>`;
    });

    const inlineCodeRegex = /`([^`]+)`/g;
    html = html.replace(inlineCodeRegex, '<code>$1</code>');

    const boldRegex = /\*\*([^*]+)\*\*/g;
    html = html.replace(boldRegex, '<strong>$1</strong>');

    const italicRegex = /\*([^*]+)\*/g;
    html = html.replace(italicRegex, '<em>$1</em>');

    const h3Regex = /^### (.+)$/gm;
    html = html.replace(h3Regex, '<h3>$1</h3>');

    const h2Regex = /^## (.+)$/gm;
    html = html.replace(h2Regex, '<h2>$1</h2>');

    const h1Regex = /^# (.+)$/gm;
    html = html.replace(h1Regex, '<h1>$1</h1>');

    const blockquoteRegex = /^> (.+)$/gm;
    html = html.replace(blockquoteRegex, '<blockquote>$1</blockquote>');

    const ulRegex = /^[\-\*+] (.+)$/gm;
    html = html.replace(ulRegex, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>)(?=<li>|$)/gs, '<ul>$&</ul>');

    const olRegex = /^\d+\. (.+)$/gm;
    html = html.replace(olRegex, '<li>$1</li>');

    const paragraphs = html.split(/\n\n+/);
    html = paragraphs.map(p => {
      p = p.trim();
      if (!p) return '';
      if (p.startsWith('<pre>') || p.startsWith('<ul>') || p.startsWith('<ol>') || p.startsWith('<h') || p.startsWith('<blockquote>')) {
        return p;
      }
      p = p.replace(/\n/g, '<br>');
      return `<p>${p}</p>`;
    }).join('\n');

    html = html.replace(/<p><\/p>/g, '');
    return html;
  }

  function createMessage(role, content, label) {
    const div = document.createElement('div');
    div.className = 'message ' + role;

    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = role === 'assistant' ? 'A' : 'U';

    const contentDiv = document.createElement('div');
    contentDiv.className = 'message-content';

    if (role === 'assistant' && label) {
      const labelEl = document.createElement('div');
      labelEl.className = 'message-label';
      labelEl.textContent = label;
      contentDiv.appendChild(labelEl);
    }

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    bubble.innerHTML = role === 'assistant' ? parseMarkdown(content) : escapeHtml(content);
    contentDiv.appendChild(bubble);

    div.appendChild(avatar);
    div.appendChild(contentDiv);

    return div;
  }

  function addMessage(role, content, label) {
    hideEmpty();
    const msgEl = createMessage(role, content, label);
    messagesEl.appendChild(msgEl);
    scrollToBottom();
    return msgEl;
  }

  function updateMessage(msgEl, content) {
    const bubble = msgEl.querySelector('.message-bubble');
    if (bubble) {
      bubble.innerHTML = parseMarkdown(content);
      scrollToBottom();
    }
  }

  function showTyping() {
    if (document.querySelector('.typing-container')) return;
    hideEmpty();

    const container = document.createElement('div');
    container.className = 'message';
    container.id = 'typingMsg';

    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.style.cssText = 'background: linear-gradient(135deg, #10b981, #059669); color: white;';
    avatar.textContent = 'A';

    const contentDiv = document.createElement('div');
    contentDiv.className = 'message-content';

    const bubble = document.createElement('div');
    bubble.className = 'typing-bubble';
    bubble.innerHTML = '<span></span><span></span><span></span>';
    contentDiv.appendChild(bubble);

    container.appendChild(avatar);
    container.appendChild(contentDiv);
    messagesEl.appendChild(container);
    scrollToBottom();
  }

  function hideTyping() {
    const typing = document.getElementById('typingMsg');
    if (typing) typing.remove();
  }

  function hideEmpty() {
    if (emptyState) emptyState.style.display = 'none';
  }

  function showEmpty() {
    if (emptyState) emptyState.style.display = 'flex';
    messagesEl.innerHTML = '';
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      chatContainer.scrollTop = chatContainer.scrollHeight;
    });
  }

  function showApproval(toolName, args) {
    hideTyping();
    let detail = '';
    if (toolName === 'exec') detail = args.command || '';
    else if (toolName === 'write_file') detail = `File: ${args.path || 'Unknown'}\n\n${args.content || ''}`;
    else if (toolName === 'create_files') {
      const files = args.files || [];
      detail = `${files.length} file(s):\n\n${files.map(f => `• ${f.path}`).join('\n')}`;
    } else {
      detail = JSON.stringify(args, null, 2);
    }

    const card = document.createElement('div');
    card.className = 'approval-card';
    card.innerHTML = `
      <div class="approval-header">
        <div class="approval-icon">⚠</div>
        <div class="approval-title">Permission Required</div>
      </div>
      <div class="approval-detail">${escapeHtml(detail)}</div>
      <div class="approval-actions">
        <button class="approval-btn approve" data-action="approve">✓ Approve</button>
        <button class="approval-btn deny" data-action="deny">✕ Deny</button>
      </div>
    `;
    messagesEl.appendChild(card);
    scrollToBottom();

    card.querySelector('.approve').addEventListener('click', () => respondApproval(true, card));
    card.querySelector('.deny').addEventListener('click', () => respondApproval(false, card));
  }

  function respondApproval(approved, cardEl) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'approve', approved }));
    }
    if (cardEl) {
      cardEl.innerHTML = `
        <div class="approval-header">
          <div class="approval-icon">${approved ? '✓' : '✕'}</div>
          <div class="approval-title">${approved ? 'Approved' : 'Denied'}</div>
        </div>
        <div class="approval-done">${approved ? 'Running...' : 'Cancelled'}</div>
      `;
    }
    pendingApproval = false;
    updateSendButton();
  }

  function updateSendButton() {
    const hasText = inputField.value.trim().length > 0;
    sendBtn.disabled = !hasText || isStreaming || pendingApproval;
  }

  function send() {
    const text = inputField.value.trim();
    if (!text || isStreaming || pendingApproval) return;

    inputField.value = '';
    inputField.style.height = 'auto';
    sendBtn.disabled = true;
    isStreaming = true;

    addMessage('user', text);
    history.push({ role: 'user', content: text });

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'message', content: text, history }));
    } else {
      addMessage('assistant', 'Error: Not connected');
      isStreaming = false;
      updateSendButton();
      return;
    }

    showTyping();
  }

  function toggleSidebar() {
    sidebarOpen = !sidebarOpen;
    sidebar.classList.toggle('collapsed', !sidebarOpen);
    sidebar.classList.toggle('open', sidebarOpen);
    sidebarToggle.classList.toggle('shifted', sidebarOpen);
    mainContent.classList.toggle('expanded', !sidebarOpen);
  }

  function loadChats() {
    const chats = JSON.parse(localStorage.getItem('autark_chats') || '[]');
    chatList.innerHTML = '';

    chats.forEach((chat, index) => {
      const item = document.createElement('div');
      item.className = 'chat-item';
      item.innerHTML = `
        <svg class="chat-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        </svg>
        <span class="chat-item-text">${escapeHtml(chat.title || 'Chat ' + (index + 1))}</span>
        <button class="chat-item-delete">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      `;
      item.querySelector('.chat-item-delete').addEventListener('click', (e) => {
        e.stopPropagation();
        deleteChat(index);
      });
      chatList.appendChild(item);
    });
  }

  function saveChat() {
    if (history.length === 0) return;
    const chats = JSON.parse(localStorage.getItem('autark_chats') || '[]');
    const title = history[0]?.content?.slice(0, 50) || 'Chat';
    chats.unshift({ title, history: [...history] });
    if (chats.length > 50) chats.pop();
    localStorage.setItem('autark_chats', JSON.stringify(chats));
    loadChats();
  }

  function deleteChat(index) {
    const chats = JSON.parse(localStorage.getItem('autark_chats') || '[]');
    chats.splice(index, 1);
    localStorage.setItem('autark_chats', JSON.stringify(chats));
    loadChats();
  }

  function newChat() {
    if (history.length > 0) saveChat();
    history = [];
    messagesEl.innerHTML = '';
    showEmpty();
  }

  function connect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(protocol + '//' + location.host + '/ws?sessionId=' + getSessionId());

    ws.onopen = () => setStatus(true, 'Online');

    ws.onmessage = (e) => {
      try {
        handleMessage(JSON.parse(e.data));
      } catch {}
    };

    ws.onclose = () => {
      setStatus(false, 'Reconnecting...');
      if (!reconnectTimer) reconnectTimer = setTimeout(connect, 3000);
    };

    ws.onerror = () => ws.close();
  }

  function handleMessage(msg) {
    hideTyping();

    switch (msg.type) {
      case 'history':
        history = msg.entries || [];
        if (history.length === 0) {
          showEmpty();
        } else {
          hideEmpty();
          history.forEach(entry => {
            if (entry.role === 'user') addMessage('user', entry.content);
            else addMessage('assistant', entry.content);
          });
        }
        break;

      case 'reply':
        if (msg.metadata?.final === true) {
          if (msg.content) {
            addMessage('assistant', msg.content);
            history.push({ role: 'assistant', content: msg.content });
          }
          isStreaming = false;
          updateSendButton();
        } else if (msg.metadata?.intermediate === true) {
          addMessage('assistant', msg.content, 'Working...');
        } else {
          const lastMsg = messagesEl.querySelector('.message.assistant:last-child');
          if (lastMsg) {
            updateMessage(lastMsg, msg.content);
          } else {
            addMessage('assistant', msg.content);
          }
          isStreaming = false;
          updateSendButton();
        }
        break;

      case 'approval':
        pendingApproval = true;
        showApproval(msg.toolName, msg.args);
        break;

      case 'error':
        addMessage('assistant', 'Error: ' + msg.content);
        isStreaming = false;
        updateSendButton();
        break;
    }

    scrollToBottom();
  }

  inputField.addEventListener('input', () => {
    inputField.style.height = 'auto';
    inputField.style.height = Math.min(inputField.scrollHeight, 200) + 'px';
    updateSendButton();
  });

  inputField.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });

  sendBtn.addEventListener('click', send);
  sidebarToggle.addEventListener('click', toggleSidebar);
  newChatBtn.addEventListener('click', newChat);

  document.querySelectorAll('.suggestion-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      inputField.value = btn.textContent;
      inputField.focus();
      updateSendButton();
    });
  });

  loadChats();
  connect();
})();