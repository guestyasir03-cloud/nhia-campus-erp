import html2pdf from 'html2pdf.js';

function getTableInfo(el, forceLandscape = null) {
  const firstTable = el.querySelector('table');
  const firstRow = firstTable ? firstTable.querySelector('tr') : null;
  const colCount = firstRow ? firstRow.children.length : 0;
  const isLandscape = forceLandscape !== null ? forceLandscape : colCount >= 8;
  return { firstTable, colCount, isLandscape };
}

function formatTitleFromFilename(filename = '') {
  return filename
    .replace(/\.(pdf|jpe?g|csv)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function buildPrintClone(el, mode = 'pdf', forceLandscape = null, rowSlice = null, pageInfo = null, filename = '') {
  const { colCount, isLandscape } = getTableInfo(el, forceLandscape);
  const rowCount = el.querySelectorAll('tbody tr').length;
  const compactPdf = mode === 'pdf' && ((!isLandscape && rowCount >= 22) || (isLandscape && rowCount >= 16));

  const targetWidth = isLandscape
    ? (colCount >= 11
        ? Math.max(mode === 'jpeg' ? 1000 : 1120, colCount * 72)
        : (mode === 'jpeg' ? 1000 : 1120))
    : (mode === 'jpeg' ? 540 : 794);

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;pointer-events:none;z-index:-1;';

  const wrapper = document.createElement('div');
  wrapper.className = 'nhia-export-wrap';
  wrapper.style.cssText = `
    width: ${targetWidth}px;
    background: #ffffff;
    padding: ${mode === 'pdf' ? (compactPdf ? '10px 14px' : '14px 18px') : (mode === 'jpeg' && !isLandscape ? '16px 14px' : '20px 22px')};
    box-sizing: border-box;
    font-family: system-ui, -apple-system, sans-serif;
    color: #0f172a;
  `;

  const cellPad = isLandscape
    ? (colCount >= 11 ? '4px 4px' : (compactPdf ? '4.5px 5px' : '6px 5px'))
    : (compactPdf ? '4.5px 6px' : '7.5px 7px');

  const cellFont = isLandscape
    ? (colCount >= 11 ? '10px' : (compactPdf ? '10.5px' : '11.5px'))
    : (compactPdf ? '11px' : '12.5px');

  // Universal Academy Report Layout CSS (Scoped to export clone)
  const style = document.createElement('style');
  style.textContent = `
    .nhia-export-wrap, .nhia-export-wrap * { box-sizing: border-box; }
    .nhia-export-wrap table {
      width: 100% !important;
      border-collapse: collapse !important;
      table-layout: auto !important;
      margin-top: 6px !important;
    }
    .nhia-export-wrap thead { display: table-header-group !important; }
    .nhia-export-wrap thead tr, .nhia-export-wrap thead th {
      background: #1e293b !important;
      color: #ffffff !important;
      font-weight: 700 !important;
      border: 1px solid #1e293b !important;
    }
    .nhia-export-wrap tbody tr {
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      background: #ffffff !important;
    }
    .nhia-export-wrap tbody tr:nth-child(even) {
      background: #f8fafc !important;
    }
    .nhia-export-wrap th, .nhia-export-wrap td {
      padding: ${cellPad} !important;
      font-size: ${cellFont} !important;
      line-height: ${compactPdf ? '1.22' : '1.35'} !important;
      border: 1px solid #e2e8f0 !important;
      white-space: normal !important;
      word-break: normal !important;
    }
    .nhia-export-wrap th:first-child, .nhia-export-wrap td:first-child,
    .nhia-export-wrap th:nth-child(2), .nhia-export-wrap td:nth-child(2),
    .nhia-export-wrap th:nth-last-child(1), .nhia-export-wrap td:nth-last-child(1),
    .nhia-export-wrap th:nth-last-child(2), .nhia-export-wrap td:nth-last-child(2) {
      white-space: nowrap !important;
    }
  `;

  const clone = el.cloneNode(true);
  clone.style.width = '100%';
  clone.style.maxWidth = '100%';
  clone.style.overflow = 'visible';
  clone.style.border = 'none';
  clone.style.borderRadius = '0';
  clone.style.boxShadow = 'none';
  clone.style.padding = '0';

  clone.querySelectorAll('div').forEach(div => {
    if (['auto', 'hidden', 'scroll'].includes(div.style.overflowX) || ['auto', 'hidden', 'scroll'].includes(div.style.overflow)) {
      div.style.overflow = 'visible';
      div.style.overflowX = 'visible';
    }
  });

  if (rowSlice) {
    const tbody = clone.querySelector('tbody');
    if (tbody) {
      const allRows = Array.from(tbody.querySelectorAll('tr'));
      tbody.innerHTML = '';
      allRows.slice(rowSlice.start, rowSlice.end).forEach(r => tbody.appendChild(r));
    }
  }

  wrapper.appendChild(style);

  const hasAcademyHeader = (clone.textContent || '').toUpperCase().includes('NOORUL HIDAYA');
  if (!hasAcademyHeader) {
    const header = document.createElement('div');
    header.style.cssText = 'text-align:center;padding-bottom:8px;margin-bottom:8px;border-bottom:2px solid #1e293b;';
    header.innerHTML = `
      <div style="font-size:15px;font-weight:800;color:#0f172a;letter-spacing:0.3px;">NOORUL HIDAYA ISLAMIC ACADEMY</div>
      <div style="font-size:11.5px;font-weight:700;color:#2e44d2;margin-top:2px;">${formatTitleFromFilename(filename) || 'Official Campus Report'}</div>
    `;
    wrapper.appendChild(header);
  }

  wrapper.appendChild(clone);

  if (pageInfo && pageInfo.total > 1) {
    const footer = document.createElement('div');
    footer.style.cssText = 'text-align:right;font-size:10.5px;font-weight:700;color:#64748b;margin-top:8px;padding-top:5px;border-top:1px solid #e2e8f0;';
    footer.textContent = `Page ${pageInfo.current} of ${pageInfo.total}`;
    wrapper.appendChild(footer);
  }

  host.appendChild(wrapper);
  document.body.appendChild(host);

  return { host, wrapper, targetWidth, isLandscape };
}

async function renderNodeToCanvas(node, renderWidth) {
  const worker = html2pdf()
    .set({
      image: { type: 'jpeg', quality: 0.97 },
      html2canvas: {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff',
        width: renderWidth,
        windowWidth: renderWidth,
        scrollX: 0,
        scrollY: 0
      }
    })
    .from(node);
  return await worker.toCanvas().get('canvas');
}

function buildColumnPartNodes(wrapper, colCount) {
  const table = wrapper.querySelector('table');
  if (!table || colCount <= 12) return [{ node: wrapper, partLabel: '' }];

  const fixedCols = 3; // Roll, Adm No, Student Name
  const extraCols = colCount - fixedCols;
  const numParts = Math.ceil(extraCols / 9);
  const chunkSize = Math.ceil(extraCols / numParts);
  const parts = [];

  for (let p = 0; p < numParts; p++) {
    const startCol = fixedCols + p * chunkSize;
    const endCol = Math.min(colCount, startCol + chunkSize);
    const partNode = wrapper.cloneNode(true);
    partNode.querySelectorAll('table tr').forEach(tr => {
      Array.from(tr.children).forEach((cell, idx) => {
        const keep = idx < fixedCols || (idx >= startCol && idx < endCol);
        if (!keep) cell.remove();
      });
    });
    parts.push({ node: partNode, partLabel: `Part ${p + 1} of ${numParts}` });
  }
  return parts;
}

function paginateSingleTableNode(sectionNode, host, maxPageHeightPx, partLabel = '') {
  const tables = sectionNode.querySelectorAll('table');
  if (tables.length !== 1) return [sectionNode];

  const tbody = tables[0].querySelector('tbody');
  if (!tbody) return [sectionNode];

  const allRows = Array.from(tbody.querySelectorAll('tr'));
  if (allRows.length === 0) return [sectionNode];

  // Measure full height and individual row heights
  const fullHeight = sectionNode.scrollHeight;
  if (fullHeight <= maxPageHeightPx) {
    if (partLabel) {
      const f = document.createElement('div');
      f.style.cssText = 'text-align:right;font-size:10.5px;font-weight:700;color:#475569;margin-top:6px;';
      f.textContent = partLabel;
      sectionNode.appendChild(f);
    }
    return [sectionNode];
  }

  const rowHeights = allRows.map(tr => tr.offsetHeight || 26);
  const totalRowsHeight = rowHeights.reduce((a, b) => a + b, 0);
  const chromeHeight = Math.max(90, fullHeight - totalRowsHeight);
  const footerReserve = 30;
  const availableRowsHeight = Math.max(200, maxPageHeightPx - chromeHeight - footerReserve);

  const slices = [];
  let start = 0;
  let acc = 0;
  for (let i = 0; i < rowHeights.length; i++) {
    const rh = rowHeights[i];
    if (i > start && acc + rh > availableRowsHeight) {
      slices.push({ start, end: i });
      start = i;
      acc = rh;
    } else {
      acc += rh;
    }
  }
  if (start < rowHeights.length) {
    slices.push({ start, end: rowHeights.length });
  }

  const pages = slices.map((sl, idx) => {
    const pageNode = sectionNode.cloneNode(true);
    const pageTbody = pageNode.querySelector('tbody');
    if (pageTbody) {
      const clonedRows = Array.from(pageTbody.querySelectorAll('tr'));
      pageTbody.innerHTML = '';
      clonedRows.slice(sl.start, sl.end).forEach(r => pageTbody.appendChild(r));
    }
    const footer = document.createElement('div');
    footer.style.cssText = 'text-align:right;font-size:10.5px;font-weight:700;color:#64748b;margin-top:8px;padding-top:5px;border-top:1px solid #e2e8f0;';
    const pageText = `Page ${idx + 1} of ${slices.length}`;
    footer.textContent = partLabel ? `${partLabel} • ${pageText}` : pageText;
    pageNode.appendChild(footer);
    host.appendChild(pageNode);
    return pageNode;
  });

  return pages;
}

export async function exportReportPDF(elId, filename, forceLandscape = null) {
  const el = document.getElementById(elId);
  if (!el) return alert('Report content not found.');

  await new Promise(r => requestAnimationFrame(r));

  const { colCount, isLandscape } = getTableInfo(el, forceLandscape);
  const { host, wrapper } = buildPrintClone(el, 'pdf', forceLandscape, null, null, filename);

  const finalWidth = isLandscape ? 1120 : 794;
  wrapper.style.width = `${finalWidth}px`;

  const outFilename = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  const marginMm = isLandscape ? 6 : 7;
  const pageWmm = isLandscape ? 297 : 210;
  const pageHmm = isLandscape ? 210 : 297;
  const contentWmm = pageWmm - marginMm * 2;
  const contentHmm = pageHmm - marginMm * 2;
  const pxPerMm = finalWidth / contentWmm;
  const maxPageHeightPx = Math.floor(contentHmm * pxPerMm) - 18;

  try {
    const partEntries = buildColumnPartNodes(wrapper, colCount);
    const pageNodes = [];

    for (const entry of partEntries) {
      if (entry.node !== wrapper) {
        entry.node.style.width = `${finalWidth}px`;
        host.appendChild(entry.node);
      }
      const pages = paginateSingleTableNode(entry.node, host, maxPageHeightPx, entry.partLabel);
      pageNodes.push(...pages);
    }

    // Fallback for tall multi-table layouts (e.g., Combined Cash Report with 2+ tables)
    if (pageNodes.length === 1 && pageNodes[0].scrollHeight > maxPageHeightPx * 1.05 && pageNodes[0].querySelectorAll('table').length > 1) {
      await html2pdf()
        .set({
          margin: [marginMm, marginMm, marginMm, marginMm],
          filename: outFilename,
          image: { type: 'jpeg', quality: 0.97 },
          html2canvas: {
            scale: 2,
            useCORS: true,
            logging: false,
            backgroundColor: '#ffffff',
            width: finalWidth,
            windowWidth: finalWidth,
            scrollX: 0,
            scrollY: 0
          },
          jsPDF: { unit: 'mm', format: 'a4', orientation: isLandscape ? 'landscape' : 'portrait' },
          pagebreak: { mode: ['avoid-all', 'css', 'legacy'] }
        })
        .from(pageNodes[0])
        .save();
      return;
    }

    // Create jsPDF via html2pdf and place each clean page canvas with zero mid-row cuts
    const dummy = document.createElement('div');
    dummy.style.cssText = 'width:1px;height:1px;background:#ffffff;';
    host.appendChild(dummy);

    const pdf = await html2pdf()
      .set({
        margin: 0,
        jsPDF: { unit: 'mm', format: 'a4', orientation: isLandscape ? 'landscape' : 'portrait' }
      })
      .from(dummy)
      .toPdf()
      .get('pdf');

    for (let i = 0; i < pageNodes.length; i++) {
      if (i > 0) pdf.addPage();
      const canvas = await renderNodeToCanvas(pageNodes[i], finalWidth);
      if (!canvas || canvas.width === 0 || canvas.height === 0) continue;

      let drawW = contentWmm;
      let drawH = (canvas.height * drawW) / canvas.width;
      if (drawH > contentHmm) {
        const scale = contentHmm / drawH;
        drawH = contentHmm;
        drawW = drawW * scale;
      }
      const offsetX = (pageWmm - drawW) / 2;
      const imgData = canvas.toDataURL('image/jpeg', 0.96);
      pdf.addImage(imgData, 'JPEG', offsetX, marginMm, drawW, drawH);
    }

    pdf.save(outFilename);
  } catch (err) {
    alert('PDF export failed: ' + err.message);
  } finally {
    document.body.removeChild(host);
  }
}

async function renderWrapperToJPEG(wrapper, targetWidth, downloadName) {
  const canvas = await renderNodeToCanvas(wrapper, targetWidth);
  if (!canvas || canvas.width === 0 || canvas.height === 0) {
    throw new Error('Empty image canvas generated.');
  }

  await new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) return reject(new Error('Failed to create JPEG file.'));
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = downloadName;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve();
    }, 'image/jpeg', 0.95);
  });
}

export async function exportReportJPEG(elId, filename, forceLandscape = null) {
  const el = document.getElementById(elId);
  if (!el) return alert('Report content not found.');

  await new Promise(r => requestAnimationFrame(r));

  const { colCount, isLandscape } = getTableInfo(el, forceLandscape);
  const rowsPerPage = isLandscape ? 16 : 22;
  const tbody = el.querySelector('tbody');
  const totalRows = tbody ? tbody.querySelectorAll('tr').length : 0;

  const baseName = filename.replace(/\.(jpe?g)$/i, '');
  const totalPages = Math.max(1, Math.ceil(totalRows / rowsPerPage));

  // Wide tables (13+ cols) split neatly into readable JPEG parts
  const isWide = colCount > 12;
  const fixedCols = 3;
  const extraCols = isWide ? colCount - fixedCols : 0;
  const numParts = isWide ? Math.ceil(extraCols / 9) : 1;
  const chunkSize = isWide ? Math.ceil(extraCols / numParts) : 0;

  for (let p = 0; p < totalPages; p++) {
    const rowSlice = totalPages > 1 ? { start: p * rowsPerPage, end: (p + 1) * rowsPerPage } : null;
    const pageInfo = totalPages > 1 ? { current: p + 1, total: totalPages } : null;

    for (let part = 0; part < numParts; part++) {
      const { host, wrapper, targetWidth } = buildPrintClone(
        el,
        'jpeg',
        forceLandscape,
        rowSlice,
        pageInfo,
        filename
      );

      let renderWidth = targetWidth;
      if (isWide) {
        renderWidth = 1050;
        wrapper.style.width = `${renderWidth}px`;
        const startCol = fixedCols + part * chunkSize;
        const endCol = Math.min(colCount, startCol + chunkSize);

        wrapper.querySelectorAll('table tr').forEach(tr => {
          Array.from(tr.children).forEach((cell, idx) => {
            const keep = idx < fixedCols || (idx >= startCol && idx < endCol);
            if (!keep) cell.remove();
          });
        });

        const partFooter = document.createElement('div');
        partFooter.style.cssText = 'text-align:right;font-size:11px;font-weight:700;color:#475569;margin-top:6px;';
        partFooter.textContent = `Part ${part + 1} of ${numParts}`;
        wrapper.appendChild(partFooter);
      }

      const suffix =
        totalPages > 1 && numParts > 1
          ? `_Page${p + 1}_Part${part + 1}.jpg`
          : totalPages > 1
            ? `_Page${p + 1}.jpg`
            : numParts > 1
              ? `_Part${part + 1}.jpg`
              : '.jpg';

      try {
        await renderWrapperToJPEG(wrapper, renderWidth, `${baseName}${suffix}`);
        if (p < totalPages - 1 || part < numParts - 1) {
          await new Promise(r => setTimeout(r, 450));
        }
      } catch (err) {
        alert(`JPEG export failed: ${err.message}`);
        return;
      } finally {
        document.body.removeChild(host);
      }
    }
  }
}

export function exportReportCSV(filename, headers, rows) {
  const csv = [
    headers.join(','),
    ...rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
