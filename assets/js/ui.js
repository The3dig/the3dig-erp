/* =========================================================
   The3dig ERP — feedback visual e sonoro
   Toasts + sons gerados via Web Audio API (sem arquivos)
   ========================================================= */
(function () {
  'use strict';

  const { utils } = window.ERP;

  /* ---------------------------------------------------------
     Toasts
     --------------------------------------------------------- */

  const TOAST_ICONS = {
    success: 'i-check',
    warning: 'i-alert',
    danger: 'i-alert',
    info: 'i-bell'
  };

  function showToast(title, message, type, duration) {
    const stack = document.getElementById('toastStack');
    if (!stack) return;

    const tone = TOAST_ICONS[type] ? type : 'info';
    const toast = document.createElement('div');
    toast.className = `toast toast-${tone}`;
    toast.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
    toast.innerHTML = `
      <span class="toast-icon"><svg class="icon"><use href="#${TOAST_ICONS[tone]}"/></svg></span>
      <div class="toast-body">
        <strong>${utils.escapeHtml(title)}</strong>
        ${message ? `<p>${utils.escapeHtml(message)}</p>` : ''}
      </div>
      <button type="button" class="toast-close" aria-label="Fechar aviso">
        <svg class="icon"><use href="#i-x"/></svg>
      </button>
    `;

    stack.appendChild(toast);
    // Com uma janela aberta, só o que está na camada do topo aparece: refaz o empilhamento a cada aviso.
    if (stack.showPopover) {
      if (stack.matches(':popover-open')) stack.hidePopover();
      stack.showPopover();
    }

    while (stack.children.length > 4) {
      stack.firstElementChild.remove();
    }

    let dismissed = false;
    let timer = null;

    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      window.clearTimeout(timer);
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    }

    toast.querySelector('.toast-close').addEventListener('click', dismiss);
    timer = window.setTimeout(dismiss, duration || (tone === 'danger' ? 6200 : 4600));
  }

  const Toast = {
    show: showToast,
    success(title, message, duration) {
      showToast(title, message, 'success', duration);
    },
    warning(title, message, duration) {
      showToast(title, message, 'warning', duration);
    },
    danger(title, message, duration) {
      showToast(title, message, 'danger', duration);
    },
    info(title, message, duration) {
      showToast(title, message, 'info', duration);
    }
  };

  /* ---------------------------------------------------------
     Sons
     --------------------------------------------------------- */

  let audioContext = null;
  let soundEnabled = true;

  function getContext() {
    if (audioContext) {
      if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
      }
      return audioContext;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      audioContext = new AudioContextClass();
      return audioContext;
    } catch (error) {
      return null;
    }
  }

  function tone(frequency, startOffset, duration, options) {
    const context = getContext();
    if (!context) return;

    const opts = options || {};
    const startAt = context.currentTime + startOffset;

    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = opts.type || 'sine';
    oscillator.frequency.setValueAtTime(frequency, startAt);

    if (opts.endFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(opts.endFrequency, startAt + duration);
    }

    const volume = opts.volume == null ? 0.12 : opts.volume;
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.03);
  }

  function saleChime() {
    if (!soundEnabled) return;
    tone(659.25, 0, 0.12, { type: 'triangle', volume: 0.11 });
    tone(987.77, 0.1, 0.18, { type: 'triangle', volume: 0.1 });
  }

  function stockAlarm() {
    if (!soundEnabled) return;
    const pulses = [
      { at: 0, high: 932.33, low: 698.46 },
      { at: 0.34, high: 932.33, low: 698.46 }
    ];
    pulses.forEach((pulse) => {
      tone(pulse.high, pulse.at, 0.13, { type: 'triangle', volume: 0.1 });
      tone(pulse.low, pulse.at + 0.14, 0.17, { type: 'triangle', volume: 0.1 });
    });
  }

  const Sound = {
    sale: saleChime,
    alarm: stockAlarm,

    get enabled() {
      return soundEnabled;
    },

    setEnabled(value) {
      soundEnabled = Boolean(value);
    },

    toggle() {
      Sound.setEnabled(!soundEnabled);
      return soundEnabled;
    }
  };

  /* Impressão: documento limpo num iframe oculto (lista de separação, pedido de compra…). */
  const Print = {
    document(title, bodyHtml) {
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
      document.body.appendChild(frame);
      const doc = frame.contentDocument;
      const safeTitle = String(title).replace(/[<>&]/g, '');
      doc.open();
      doc.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${safeTitle}</title>
        <style>
          *{box-sizing:border-box} body{font:12px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;margin:24px}
          h1{font-size:18px;margin:0 0 2px} .sub{color:#555;margin:0 0 16px}
          table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
          th{font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:#555;border-bottom:2px solid #111}
          .num{text-align:right;font-variant-numeric:tabular-nums} .box{width:16px;height:16px;border:1.5px solid #111;border-radius:3px;display:inline-block}
          .muted{color:#666} .tot td{font-weight:700;border-top:2px solid #111} .sign{margin-top:40px;display:flex;gap:40px}
          .sign div{flex:1;border-top:1px solid #111;padding-top:4px;color:#555}
          @page{margin:14mm}
        </style></head><body>${bodyHtml}</body></html>`);
      doc.close();
      const run = () => {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        setTimeout(() => frame.remove(), 1500);
      };
      if (doc.readyState === 'complete') setTimeout(run, 50);
      else frame.onload = run;
    }
  };

  /** Foto do produto; sem foto (ou se ela não abrir), as iniciais do nome. */
  function Thumb(product, size) {
    // A miniatura tem o mesmo endereço da foto, com outro final (ver photos.js).
    const photo = product.photoUrl
      ? `<img src="${utils.escapeHtml(product.photoUrl.replace(/-[go]\.jpg(?=$|\?)/, '-p.jpg'))}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" onerror="this.remove()">`
      : '';
    return `<span class="prod-avatar ${size || ''}" style="--h:${utils.hue(product.name)}">${utils.escapeHtml(utils.initials(product.name))}${photo}</span>`;
  }

  window.ERP.Toast = Toast;
  window.ERP.Sound = Sound;
  window.ERP.Print = Print;
  window.ERP.Thumb = Thumb;
})();
