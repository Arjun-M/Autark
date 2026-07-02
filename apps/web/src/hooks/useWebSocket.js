import { useEffect, useRef, useState, useCallback } from 'react';

export default function useWebSocket(sessionId) {
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState([]);
  const [history, setHistory] = useState([]);
  const [approval, setApproval] = useState(null);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [thinking, setThinking] = useState([]);

  // Keep a reference to the active typing animation interval to clear it if needed
  const typingIntervalRef = useRef(null);

  // Keep a reference to the active EventSource and connection trigger
  const esRef = useRef(null);
  const connectSSERef = useRef(null);

  const connectSSE = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    const token = localStorage.getItem('autark_token');
    if (!token || !sessionId) {
      setConnected(false);
      return;
    }

    const url = `/api/stream/${sessionId}?token=${encodeURIComponent(token)}`;
    const es = new EventSource(url);
    esRef.current = es;

    es.onopen = () => {
      setConnected(true);
    };

    es.onerror = (err) => {
      setConnected(false);
      fetch('/api/heartbeat', {
        headers: { 'Authorization': `Bearer ${token}` }
      }).then(res => {
        if (res.status === 401) {
          localStorage.removeItem('autark_token');
          window.dispatchEvent(new CustomEvent('autark:unauthorized'));
        }
      }).catch(() => {});
    };

    es.addEventListener('init', (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.streaming) {
          let initialMessages = data.messages || [];
          const contentParts = [];
          if (data.buffer) {
            contentParts.push({ type: 'text', value: data.buffer });
          }
          if (data.thinking) {
            data.thinking.forEach(step => {
              contentParts.push({ type: 'thinking', value: step });
            });
          }
          const assistantMsg = {
            role: 'assistant',
            content: contentParts,
            streaming: true,
            timestamp: Date.now()
          };

          setMessages(prev => {
            let baseMessages = [...initialMessages];
            const lastMsg = prev[prev.length - 1];
            if (lastMsg && lastMsg.role === 'user') {
              const alreadyHas = baseMessages.some(m => m.role === 'user' && JSON.stringify(m.content) === JSON.stringify(lastMsg.content));
              if (!alreadyHas) {
                baseMessages = [...baseMessages, lastMsg];
              }
            }
            return [...baseMessages, assistantMsg];
          });

          setHistory(prev => {
            let baseMessages = [...initialMessages];
            const lastMsg = prev[prev.length - 1];
            if (lastMsg && lastMsg.role === 'user') {
              const alreadyHas = baseMessages.some(m => m.role === 'user' && JSON.stringify(m.content) === JSON.stringify(lastMsg.content));
              if (!alreadyHas) {
                baseMessages = [...baseMessages, lastMsg];
              }
            }
            return [...baseMessages, assistantMsg];
          });

          setSending(true);
        }
      } catch (err) {
        console.error('SSE init parsing error:', err);
      }
    });

    es.addEventListener('token', (e) => {
      try {
        const data = JSON.parse(e.data);
        const delta = data.delta || '';

        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && last.streaming) {
            let contentParts = Array.isArray(last.content) ? [...last.content] : [{ type: 'text', value: String(last.content) }];
            if (contentParts.length > 0 && contentParts[contentParts.length - 1].type === 'text') {
              const lastText = contentParts[contentParts.length - 1];
              contentParts[contentParts.length - 1] = {
                ...lastText,
                value: lastText.value + delta
              };
            } else {
              contentParts.push({ type: 'text', value: delta });
            }
            return [...prev.slice(0, -1), { ...last, content: contentParts }];
          }
          const filtered = (last && last.role === 'intermediate') ? prev.slice(0, -1) : prev;
          return [...filtered, {
            role: 'assistant',
            content: [{ type: 'text', value: delta }],
            streaming: true,
            timestamp: Date.now()
          }];
        });

        setHistory(prev => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && last.streaming) {
            let contentParts = Array.isArray(last.content) ? [...last.content] : [{ type: 'text', value: String(last.content) }];
            if (contentParts.length > 0 && contentParts[contentParts.length - 1].type === 'text') {
              const lastText = contentParts[contentParts.length - 1];
              contentParts[contentParts.length - 1] = {
                ...lastText,
                value: lastText.value + delta
              };
            } else {
              contentParts.push({ type: 'text', value: delta });
            }
            return [...prev.slice(0, -1), { ...last, content: contentParts }];
          }
          const filtered = (last && last.role === 'intermediate') ? prev.slice(0, -1) : prev;
          return [...filtered, {
            role: 'assistant',
            content: [{ type: 'text', value: delta }],
            streaming: true,
            timestamp: Date.now()
          }];
        });
      } catch (err) {
        console.error('SSE token parsing error:', err);
      }
    });

    es.addEventListener('message', (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.role === 'assistant') {
          if (typingIntervalRef.current) {
            clearInterval(typingIntervalRef.current);
            typingIntervalRef.current = null;
          }
          typeMessageProgressive(msg);
        } else if (msg.role === 'user') {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'user') {
              return prev;
            }
            return [...prev, msg];
          });
          setHistory(prev => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'user') {
              return prev;
            }
            return [...prev, msg];
          });
        }
      } catch (err) {
        console.error('SSE message parsing error:', err);
      }
    });

    es.addEventListener('thinking_step', (e) => {
      try {
        const stepObj = JSON.parse(e.data);

        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && last.streaming) {
            let contentParts = Array.isArray(last.content) ? [...last.content] : [{ type: 'text', value: String(last.content) }];
            contentParts.push({ type: 'thinking', value: stepObj });
            return [...prev.slice(0, -1), { ...last, content: contentParts }];
          }
          return prev;
        });
        setHistory(prev => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && last.streaming) {
            let contentParts = Array.isArray(last.content) ? [...last.content] : [{ type: 'text', value: String(last.content) }];
            contentParts.push({ type: 'thinking', value: stepObj });
            return [...prev.slice(0, -1), { ...last, content: contentParts }];
          }
          return prev;
        });
      } catch (err) {
        console.error('SSE thinking_step parsing error:', err);
      }
    });

    es.addEventListener('tool_status', (e) => {
      try {
        const status = JSON.parse(e.data);
        
        if (status.status === 'started') {
          setThinking(prev => [
            ...prev,
            {
              id: `${status.toolName}_${Date.now()}`,
              toolName: status.toolName,
              status: status.status,
              args: status.args || {},
              timestamp: Date.now(),
            }
          ]);
        } else {
          setThinking(prev => {
            const idx = [...prev].reverse().findIndex(t => t.toolName === status.toolName && t.status === 'started');
            if (idx !== -1) {
              const realIdx = prev.length - 1 - idx;
              const updated = [...prev];
              updated[realIdx] = {
                ...updated[realIdx],
                status: status.status,
                error: status.error,
              };
              return updated;
            }
            return prev;
          });
        }
      } catch (err) {
        console.error('SSE tool_status parsing error:', err);
      }
    });

    es.addEventListener('thinking', (e) => {
      try {
        const data = JSON.parse(e.data);
        setSending(data.active);
      } catch {}
    });

    es.addEventListener('done', (e) => {
      setSending(false);
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && last.streaming) {
          return [...prev.slice(0, -1), { ...last, streaming: false, animating: false }];
        }
        return prev;
      });
      setHistory(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && last.streaming) {
          return [...prev.slice(0, -1), { ...last, streaming: false, animating: false }];
        }
        return prev;
      });

      // Stream done! Close the SSE connection
      if (esRef.current === es) {
        es.close();
        esRef.current = null;
      }
    });

    es.addEventListener('approval', (e) => {
      try {
        const data = JSON.parse(e.data);
        setApproval(data);
        if (data) {
          setSending(false); // Pause stream loader
          
          // Suspended for approval! Close the SSE connection
          if (esRef.current === es) {
            es.close();
            esRef.current = null;
          }
        }
      } catch {}
    });

    es.addEventListener('error', (e) => {
      let errMsg = 'An error occurred during agent execution';
      try {
        const data = JSON.parse(e.data);
        if (data.message) {
          errMsg = data.message;
          console.error('Agent execution error:', data.message);
        }
      } catch {}

      setSending(false);
      setMessages(prev => {
        const last = prev[prev.length - 1];
        const next = [...prev];
        if (last && last.role === 'assistant' && last.streaming) {
          next[next.length - 1] = {
            ...last,
            streaming: false,
            animating: false,
            content: `[ERROR] ${errMsg}`
          };
        } else {
          next.push({
            role: 'assistant',
            content: `[ERROR] ${errMsg}`,
            timestamp: Date.now()
          });
        }
        return next;
      });
      setHistory(prev => {
        const last = prev[prev.length - 1];
        const next = [...prev];
        if (last && last.role === 'assistant' && last.streaming) {
          next[next.length - 1] = {
            ...last,
            streaming: false,
            animating: false,
            content: `[ERROR] ${errMsg}`
          };
        } else {
          next.push({
            role: 'assistant',
            content: `[ERROR] ${errMsg}`,
            timestamp: Date.now()
          });
        }
        return next;
      });

      // Error occurred! Close the SSE connection
      if (esRef.current === es) {
        es.close();
        esRef.current = null;
      }
    });

    es.addEventListener('session_name', (e) => {
      try {
        const data = JSON.parse(e.data);
        window.dispatchEvent(new CustomEvent('autark:session_name', {
          detail: { sessionId, name: data.name },
        }));
      } catch (err) {
        console.error('SSE session_name parsing error:', err);
      }
    });
  }, [sessionId]);

  // Make connectSSE triggerable outside useEffect via a ref
  useEffect(() => {
    connectSSERef.current = connectSSE;
  }, [connectSSE]);

  const approveTool = useCallback(async (approved) => {
    try {
      const token = localStorage.getItem('autark_token') || '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      
      // Resume the stream loader and clear the approval card immediately
      setSending(true);
      setApproval(null);

      // Start the stream to listen to execution events
      connectSSERef.current?.();

      const res = await fetch('/api/approve', {
        method: 'POST',
        headers,
        body: JSON.stringify({ sessionId, approved }),
      });
      if (!res.ok) {
        console.error('Approve tool failed');
        setSending(false);
      }
    } catch (err) {
      console.error('Approve tool error:', err);
      setSending(false);
    }
  }, [sessionId]);

  const sendMessage = useCallback(async (content, hist = []) => {
    if (!content.trim() || sending) return;
    setSending(true);
    setThinking([]);
    try {
      const token = localStorage.getItem('autark_token') || '';
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      // Optimistically append user message to the local state immediately
      const userMsg = {
        role: 'user',
        content: [{ type: 'text', value: content }],
        timestamp: Date.now()
      };
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'user' && Array.isArray(last.content) && last.content[0]?.value === content) {
          return prev;
        }
        return [...prev, userMsg];
      });
      setHistory(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'user' && Array.isArray(last.content) && last.content[0]?.value === content) {
          return prev;
        }
        return [...prev, userMsg];
      });

      // Start the stream to listen to assistant response events
      connectSSERef.current?.();

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ content, sessionId, history: hist }),
      });
      if (!res.ok) {
        if (res.status === 401) {
          localStorage.removeItem('autark_token');
          window.dispatchEvent(new CustomEvent('autark:unauthorized'));
        }
        const err = await res.json().catch(() => ({ error: res.statusText }));
        console.error('Chat error:', err.error || res.statusText);
        setSending(false);
      }
    } catch (err) {
      console.error('Chat request failed:', err);
      setSending(false);
    }
  }, [sessionId, sending]);

  useEffect(() => {
    let mounted = true;

    // Fast typing animation effect for new incoming assistant messages
    const typeMessageProgressive = (fullMsg) => {
      if (typingIntervalRef.current) {
        clearInterval(typingIntervalRef.current);
      }

      if (Array.isArray(fullMsg.content)) {
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last && (last.role === 'intermediate' || last.streaming)) {
            return [...prev.slice(0, -1), fullMsg];
          }
          return [...prev, fullMsg];
        });
        setHistory(prev => {
          const last = prev[prev.length - 1];
          if (last && (last.role === 'intermediate' || last.streaming)) {
            return [...prev.slice(0, -1), fullMsg];
          }
          return [...prev, fullMsg];
        });
        return;
      }

      const fullText = fullMsg.content || '';
      const targetMsg = {
        ...fullMsg,
        content: '',
        animating: true,
      };

      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'intermediate') {
          return [...prev.slice(0, -1), targetMsg];
        }
        return [...prev, targetMsg];
      });

      setHistory(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'intermediate') {
          return [...prev.slice(0, -1), targetMsg];
        }
        return [...prev, targetMsg];
      });

      let currentLength = 0;
      const stepChars = 5;
      const intervalTime = 12;

      typingIntervalRef.current = setInterval(() => {
        currentLength += stepChars;
        if (currentLength >= fullText.length) {
          currentLength = fullText.length;
          clearInterval(typingIntervalRef.current);
          typingIntervalRef.current = null;
        }

        const visibleText = fullText.slice(0, currentLength);

        if (mounted) {
          setMessages(prev => {
            const last = prev[prev.length - 1];
            if (last && last.animating) {
              return [...prev.slice(0, -1), { ...last, content: visibleText, animating: currentLength < fullText.length }];
            }
            return prev;
          });
          setHistory(prev => {
            const last = prev[prev.length - 1];
            if (last && last.animating) {
              return [...prev.slice(0, -1), { ...last, content: visibleText, animating: currentLength < fullText.length }];
            }
            return prev;
          });
        }
      }, intervalTime);
    };

    const loadSessionData = async (sid) => {
      if (!sid) {
        if (mounted) {
          setMessages([]);
          setHistory([]);
          setApproval(null);
          setSending(false);
          setThinking([]);
          setLoading(false);
        }
        return;
      }

      const token = localStorage.getItem('autark_token');
      if (!token) {
        if (mounted) setConnected(false);
        return;
      }

      if (mounted) {
        setLoading(true);
        setConnected(true);
      }

      try {
        const headers = { 'Authorization': `Bearer ${token}` };
        const res = await fetch(`/api/sessions/${sid}`, { headers });
        if (!res.ok) {
          if (res.status === 401) {
            localStorage.removeItem('autark_token');
            window.dispatchEvent(new CustomEvent('autark:unauthorized'));
          }
          throw new Error('Failed to load session');
        }
        const data = await res.json();
        
        let initialMessages = data.messages || [];

        // Reconstruct tool step reasoning timeline
        const reconstructedThinking = [];
        if (data.toolStatuses) {
          data.toolStatuses.forEach(status => {
            if (status.status === 'started') {
              reconstructedThinking.push({
                id: `${status.toolName}_${Date.now()}_${Math.random()}`,
                toolName: status.toolName,
                status: status.status,
                args: status.args || {},
                timestamp: Date.now(),
              });
            } else {
              const idx = [...reconstructedThinking].reverse().findIndex(t => t.toolName === status.toolName && t.status === 'started');
              if (idx !== -1) {
                const realIdx = reconstructedThinking.length - 1 - idx;
                reconstructedThinking[realIdx] = {
                  ...reconstructedThinking[realIdx],
                  status: status.status,
                  error: status.error,
                };
              }
            }
          });
        }

        if (mounted) {
          if (data.streaming) {
            const contentParts = [];
            if (data.buffer) {
              contentParts.push({ type: 'text', value: data.buffer });
            }
            if (data.thinking) {
              data.thinking.forEach(step => {
                contentParts.push({ type: 'thinking', value: step });
              });
            }
            initialMessages = [...initialMessages, {
              role: 'assistant',
              content: contentParts,
              streaming: true,
              timestamp: Date.now()
            }];
            setMessages(initialMessages);
            setHistory(initialMessages);
            setApproval(data.approval || null);
            setSending(true);
            setThinking(reconstructedThinking);
            
            // Connect to catch up on active stream
            connectSSE();
          } else {
            setMessages(initialMessages);
            setHistory(initialMessages);
            setApproval(data.approval || null);
            setSending(false);
            setThinking(reconstructedThinking);
          }
          setLoading(false);
        }
      } catch (err) {
        console.error('Error loading session data:', err);
        if (mounted) setLoading(false);
      }
    };

    loadSessionData(sessionId);

    const onAuth = () => {
      if (mounted) loadSessionData(sessionId);
    };

    const onUnauth = () => {
      if (mounted) {
        setConnected(false);
        if (esRef.current) {
          esRef.current.close();
          esRef.current = null;
        }
        if (typingIntervalRef.current) {
          clearInterval(typingIntervalRef.current);
          typingIntervalRef.current = null;
        }
      }
    };

    window.addEventListener('autark:unauthorized', onUnauth);
    window.addEventListener('autark:authenticated', onAuth);

    return () => {
      mounted = false;
      window.removeEventListener('autark:unauthorized', onUnauth);
      window.removeEventListener('autark:authenticated', onAuth);
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
      if (typingIntervalRef.current) {
        clearInterval(typingIntervalRef.current);
      }
    };
  }, [sessionId, connectSSE]);

  const on = useCallback(() => {}, []);
  const send = useCallback(() => {}, []);

  return { connected, messages, history, approval, sending, sendMessage, approveTool, loading, thinking, on, send };
}
