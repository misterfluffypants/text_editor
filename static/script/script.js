(() => {
    const editor = document.getElementById('editor');
    const gutter = document.getElementById('gutter');
    const pos = document.getElementById('pos');
    const info = document.getElementById('info');
    const undoInfo = document.getElementById('undoInfo');
    const openBtn = document.getElementById('openBtn');
    const saveBtn = document.getElementById('saveBtn');
    const toggleTheme = document.getElementById('toggleTheme');
    const app = document.getElementById('app');

    const windowId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : Math.random().toString(36).slice(2);

    const channelName = 'simple-text-editor-bc';
    let bc = null;
    if ('BroadcastChannel' in window) {
        bc = new BroadcastChannel(channelName);
    } else {
        bc = {
            postMessage(msg){
                localStorage.setItem('__editor_sync__', JSON.stringify({ts:Date.now(), msg}));
            },
            addEventListener(_,cb){ window.addEventListener('storage', (e)=>{ if(e.key==='__editor_sync__' && e.newValue) cb({data:JSON.parse(e.newValue).msg}); }) }
        };
    }

    let history = [];
    let historyIndex = -1;
    let currentGroup = null;
    let groupTimer = null;
    const GROUP_TIMEOUT = 700;

    function initEmpty() {
        const initial = { content: '', selStart: 0, selEnd: 0 };
        history = [initial];
        historyIndex = 0;
    }

    initEmpty();

    // utilities
    function setEditorContent(content, restoreSel = null, recordHistory = false, originId = null){
        const prev = editor.value;
        const prevSel = { start: editor.selectionStart, end: editor.selectionEnd };

        editor.value = content;

        if (restoreSel){
            try {
                editor.setSelectionRange(restoreSel.start, restoreSel.end);
            } catch(e){}
        } else {
            const len = editor.value.length;
            const s = Math.min(prevSel.start, len);
            const e = Math.min(prevSel.end, len);
            try { editor.setSelectionRange(s,e); } catch(e){}
        }

        updateGutter();
        updateStatus();

        if (recordHistory) {
            if (historyIndex < history.length - 1) {
                history = history.slice(0, historyIndex + 1);
            }
            history.push({ content, selStart: editor.selectionStart, selEnd: editor.selectionEnd });
            historyIndex = history.length - 1;
            broadcastState(originId || windowId);
        }
    }

    function broadcastState(originId){
        const payload = {
            type: 'sync',
            origin: originId || windowId,
            content: editor.value,
            history,
            historyIndex,
            timestamp: Date.now()
        };
        try {
            bc.postMessage(payload);
        } catch(e){
            if (bc && typeof bc.postMessage === 'function') bc.postMessage(payload);
        }
        updateStatus();
    }

    function requestSync(){
        const payload = { type: 'request_sync', origin: windowId, timestamp: Date.now() };
        bc.postMessage(payload);
    }

    if (bc && typeof bc.addEventListener === 'function') {
        bc.addEventListener('message', (ev) => {
            const msg = ev.data;
            if (!msg || msg.origin === windowId) return;
            handleRemoteMessage(msg);
        });
    } else if (typeof window.addEventListener === 'function') {
        bc.addEventListener('message', (ev) => {
            const msg = ev.data;
            if (!msg || msg.origin === windowId) return;
            handleRemoteMessage(msg);
        });
    }

    function handleRemoteMessage(msg){
        switch(msg.type){
            case 'sync':
                const oldSel = { start: editor.selectionStart, end: editor.selectionEnd };
                const oldVal = editor.value;
                editor.value = msg.content;
                const len = editor.value.length;
                const s = Math.min(oldSel.start, len);
                const e = Math.min(oldSel.end, len);
                try { editor.setSelectionRange(s,e); } catch(e){}
                history = msg.history || history;
                historyIndex = (typeof msg.historyIndex === 'number') ? msg.historyIndex : history.length - 1;
                updateGutter();
                updateStatus();
                break;
            case 'request_sync':
                const reply = {
                    type: 'sync',
                    origin: windowId,
                    content: editor.value,
                    history,
                    historyIndex,
                    timestamp: Date.now()
                };
                bc.postMessage(reply);
                break;
            default:
                break;
        }
    }

    function updateGutter(){
        const lines = editor.value.split('\n').length;
        const max = Math.max(1, lines);
        let s = '';
        for (let i=1;i<=max;i++){
            s += i + (i < max ? '\n' : '');
        }
        gutter.textContent = s;
        info.textContent = `Lines: ${max}`;
    }

    function updateStatus(){
        const cursor = editor.selectionStart;
        const lines = editor.value.slice(0, cursor).split('\n');
        const line = lines.length;
        const col = lines[lines.length - 1].length + 1;
        pos.textContent = `Ln ${line}, Col ${col}`;
        undoInfo.textContent = `Undo: ${historyIndex}`;
    }

    editor.addEventListener('input', (e) => {
        const val = editor.value;

        const now = Date.now();
        const isTyping = true;
        clearTimeout(groupTimer);

        if (!currentGroup) {
            if (historyIndex < history.length - 1) history = history.slice(0, historyIndex + 1);
            history.push({ content: val, selStart: editor.selectionStart, selEnd: editor.selectionEnd });
            historyIndex = history.length - 1;
            currentGroup = { kind: 'edit', timestamp: now };
        } else {
            history[history.length - 1] = { content: val, selStart: editor.selectionStart, selEnd: editor.selectionEnd };
        }

        groupTimer = setTimeout(() => {
            currentGroup = null;
            broadcastState(windowId);
        }, GROUP_TIMEOUT);

        updateGutter();
        updateStatus();
    });

    editor.addEventListener('keydown', (e) => {
        const ctrl = e.ctrlKey || e.metaKey;

        if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            undo();
            return;
        }
        if (ctrl && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
            e.preventDefault();
            redo();
            return;
        }

        if (ctrl && e.key.toLowerCase() === 'c') {
            return;
        }
        if (ctrl && e.key.toLowerCase() === 'v') {
            return;
        }

        if (ctrl && e.key.toLowerCase() === 'o') {
            e.preventDefault();
            openNewWindow();
            return;
        }
    });

    function undo(){
        if (historyIndex <= 0) return;
        historyIndex--;
        const snapshot = history[historyIndex];
        if (snapshot) {
            editor.value = snapshot.content;
            try { editor.setSelectionRange(snapshot.selStart, snapshot.selEnd); } catch(e){}
            updateGutter();
            updateStatus();
            broadcastState(windowId);
        }
    }

    function redo(){
        if (historyIndex >= history.length - 1) return;
        historyIndex++;
        const snapshot = history[historyIndex];
        if (snapshot) {
            editor.value = snapshot.content;
            try { editor.setSelectionRange(snapshot.selStart, snapshot.selEnd); } catch(e){}
            updateGutter();
            updateStatus();
            broadcastState(windowId);
        }
    }

    async function copySelectionToClipboard(){
        const sel = editor.value.substring(editor.selectionStart, editor.selectionEnd);
        if (!sel) return;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(sel);
            } else {
                const ta = document.createElement('textarea');
                ta.value = sel; document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            }
        } catch (err) {
            console.warn('Copy failed', err);
        }
    }

    async function pasteFromClipboard(){
        try {
            let text = '';
            if (navigator.clipboard && navigator.clipboard.readText) {
                text = await navigator.clipboard.readText();
            } else {
                document.execCommand('paste');
                return;
            }
            const s = editor.selectionStart, e = editor.selectionEnd;
            const before = editor.value.slice(0, s);
            const after = editor.value.slice(e);
            const newVal = before + text + after;
            editor.value = newVal;
            const caret = before.length + text.length;
            editor.setSelectionRange(caret, caret);
            if (historyIndex < history.length - 1) history = history.slice(0, historyIndex + 1);
            history.push({ content: newVal, selStart: caret, selEnd: caret });
            historyIndex = history.length - 1;
            broadcastState(windowId);
            updateGutter();
            updateStatus();
        } catch (err) {
            console.warn('Paste failed', err);
        }
    }

    openBtn.addEventListener('click', openNewWindow);
    saveBtn.addEventListener('click', downloadText);
    toggleTheme.addEventListener('click', () => {
        app.classList.toggle('light');
    });

    function openNewWindow(){
        window.open(window.location.href, '_blank');
    }

    function downloadText(){
        const blob = new Blob([editor.value], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'document.txt';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
    editor.addEventListener('scroll', () => {
        gutter.scrollTop = editor.scrollTop;
        gutter.scrollLeft = editor.scrollLeft;
    });

    editor.addEventListener('select', updateStatus);
    editor.addEventListener('keyup', updateStatus);
    editor.addEventListener('click', updateStatus);

    document.addEventListener('keydown', async (e) => {
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl && e.key.toLowerCase() === 'c') {
            setTimeout(() => { copySelectionToClipboard(); }, 0);
        }
        if (ctrl && e.key.toLowerCase() === 'v') {
            setTimeout(() => { /* nothing */ }, 0);
        }
    });

    window.addEventListener('focus', () => { /* no-op */ });
    window.addEventListener('blur', () => { /* no-op */ });

    window.addEventListener('load', () => {
        setTimeout(() => {
            requestSync();
        }, 120);
    });

    window._simpleEditor = {
        getContent: () => editor.value,
        setContent: (c) => setEditorContent(c, null, true, windowId),
        undo, redo,
        history, getHistory: () => history,
        windowId
    };

    editor.focus();
    updateGutter();
    updateStatus();
})();