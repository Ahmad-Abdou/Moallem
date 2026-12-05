function loadImageSafe(src: string, timeoutMs = 1500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
) {
  const words = text.trim().split(/\s+/);
  let line = '';
  let lineCount = 0;

  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y + lineCount * lineHeight);
      lineCount++;
      if (lineCount >= maxLines) return;
      line = words[i];
    } else {
      line = test;
    }
  }
  if (line && lineCount < maxLines) {
    ctx.fillText(line, x, y + lineCount * lineHeight);
  }
}

async function serializeSvgToImage(
  svgEl: SVGSVGElement,
  rectOverride?: DOMRect,
): Promise<HTMLImageElement | null> {
  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    // Strip any external <image> elements that could taint the canvas
    const imgs = clone.querySelectorAll('image');
    imgs.forEach((im) => {
      const href = im.getAttribute('href') || im.getAttribute('xlink:href') || '';
      if (!href.startsWith('data:')) {
        im.remove();
      }
    });
    const rect = rectOverride ?? svgEl.getBoundingClientRect();
    if (!clone.getAttribute('xmlns')) {
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }
    clone.setAttribute('width', String(Math.max(1, Math.round(rect.width))));
    clone.setAttribute('height', String(Math.max(1, Math.round(rect.height))));

    const xml = new XMLSerializer().serializeToString(clone);
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    return await loadImageSafe(dataUrl);
  } catch {
    return null;
  }
}

/**
 * Captures a compressed JPEG snapshot (<= 640px wide) of the Visual Board
 * using an offscreen canvas without risking tainted-canvas SecurityErrors.
 */
export async function captureBoardSnapshot(
  boardEl: HTMLElement | null,
  overlayCanvas?: HTMLCanvasElement | null,
): Promise<string | null> {
  if (!boardEl) return null;

  try {
    const rootRect = boardEl.getBoundingClientRect();
    if (rootRect.width < 10 || rootRect.height < 10) return null;

    const targetWidth = Math.min(640, Math.round(rootRect.width));
    const scale = targetWidth / rootRect.width;
    const targetHeight = Math.max(180, Math.round(rootRect.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // 1. Studio slate background + subtle dot grid
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, targetWidth, targetHeight);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
    const gridStep = 20 * scale;
    for (let gx = gridStep / 2; gx < targetWidth; gx += gridStep) {
      for (let gy = gridStep / 2; gy < targetHeight; gy += gridStep) {
        ctx.fillRect(gx, gy, 1, 1);
      }
    }

    // 2. Render board element cards & labels
    const cards = boardEl.querySelectorAll<HTMLElement>('[data-board-card="true"]');
    cards.forEach((card) => {
      const r = card.getBoundingClientRect();
      const x = (r.left - rootRect.left) * scale;
      const y = (r.top - rootRect.top) * scale;
      const w = r.width * scale;
      const h = r.height * scale;
      if (w <= 2 || h <= 2) return;

      ctx.save();
      drawRoundedRect(ctx, x, y, w, h, 10 * scale);
      ctx.fillStyle = '#162033';
      ctx.fill();
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = Math.max(1, scale);
      ctx.stroke();

      const label = card.getAttribute('data-board-label');
      if (label) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = `600 ${Math.max(9, Math.round(11 * scale))}px Inter, system-ui, sans-serif`;
        ctx.fillText(label, x + 12 * scale, y + 18 * scale, Math.max(20, w - 24 * scale));
      }
      ctx.restore();
    });

    // 3. Render readable text blocks inside structured elements (skip SVG text)
    const textEls = boardEl.querySelectorAll<HTMLElement>('[data-snapshot-text="true"]');
    textEls.forEach((el) => {
      const r = el.getBoundingClientRect();
      const text = el.innerText?.trim();
      if (!text || r.width <= 2 || r.height <= 2) return;
      const x = (r.left - rootRect.left) * scale;
      const y = (r.top - rootRect.top) * scale;
      const w = r.width * scale;

      ctx.save();
      ctx.fillStyle = '#E2E8F0';
      const fontSize = Math.max(9, Math.round(12 * scale));
      ctx.font = `${fontSize}px Inter, system-ui, sans-serif`;
      drawWrappedText(ctx, text, x + 4, y + fontSize + 2, Math.max(24, w - 8), fontSize * 1.35, 6);
      ctx.restore();
    });

    // 4. Composite safe inline <svg> diagrams/plots
    const svgs = Array.from(boardEl.querySelectorAll<SVGSVGElement>('svg'));
    for (const svg of svgs) {
      if (svg.dataset.snapshotSkip === 'true') continue;
      if (svg.dataset.snapshotLayer === 'top') continue; // drawn last, over canvases
      const r = svg.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 4) continue;
      const img = await serializeSvgToImage(svg);
      if (img) {
        const x = (r.left - rootRect.left) * scale;
        const y = (r.top - rootRect.top) * scale;
        const w = r.width * scale;
        const h = r.height * scale;
        try {
          ctx.drawImage(img, x, y, w, h);
        } catch {
          // Ignore any unexpected browser SVG taint
        }
      }
    }

    // 5. Composite safe data:/blob: <img> elements (never untrusted external URLs)
    const images = Array.from(boardEl.querySelectorAll<HTMLImageElement>('img'));
    for (const imgEl of images) {
      if (!imgEl.complete || imgEl.naturalWidth === 0) continue;
      if (!imgEl.src.startsWith('data:') && !imgEl.src.startsWith('blob:')) continue;
      const r = imgEl.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 4) continue;
      try {
        ctx.drawImage(
          imgEl,
          (r.left - rootRect.left) * scale,
          (r.top - rootRect.top) * scale,
          r.width * scale,
          r.height * scale,
        );
      } catch {
        // Skip tainted image safely
      }
    }

    // 6. Composite any canvas inside board (except overlay, drawn last)
    const canvases = Array.from(boardEl.querySelectorAll<HTMLCanvasElement>('canvas'));
    for (const c of canvases) {
      if (c === overlayCanvas || c.width === 0 || c.height === 0) continue;
      const r = c.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 4) continue;
      try {
        ctx.drawImage(
          c,
          (r.left - rootRect.left) * scale,
          (r.top - rootRect.top) * scale,
          r.width * scale,
          r.height * scale,
        );
      } catch {
        // Skip tainted canvas safely
      }
    }

    // 6b. Layers that belong on top of everything (the student's own drawing)
    for (const svg of svgs) {
      if (svg.dataset.snapshotLayer !== 'top') continue;
      const r = svg.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 4) continue;
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.querySelectorAll('[data-snapshot-skip="true"]').forEach((n) => n.remove());
      const img = await serializeSvgToImage(clone, r);
      if (img) {
        try {
          ctx.drawImage(
            img,
            (r.left - rootRect.left) * scale,
            (r.top - rootRect.top) * scale,
            r.width * scale,
            r.height * scale,
          );
        } catch {
          // Ignore any unexpected browser SVG taint
        }
      }
    }

    // 7. Overlay student's freehand annotation canvas on top
    if (overlayCanvas && overlayCanvas.width > 0 && overlayCanvas.height > 0) {
      try {
        ctx.drawImage(overlayCanvas, 0, 0, targetWidth, targetHeight);
      } catch {
        // Safe fallback
      }
    }

    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return null;
  }
}
