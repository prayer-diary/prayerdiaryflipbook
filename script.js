const pdfjsLib = window['pdfjs-dist/build/pdf'];
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

let pdfDoc = null;
let totalPdfPages = 0;
let pageFlip = null;
let isProcessing = false;
let bookletMap = {};
let currentViewMode = 'reading'; // 'reading' or 'imposition'
let isBookletLayout = true; // True for landscape (split), False for portrait (full)

// DOM Elements
const pdfUpload = document.getElementById('pdf-upload');
const welcomeScreen = document.getElementById('welcome-screen');
const flipbookViewport = document.getElementById('flipbook-viewport');
const pageInfo = document.getElementById('page-info');
const currentPageEl = document.getElementById('current-page');
const totalPagesEl = document.getElementById('total-pages');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');
const readingModeBtn = document.getElementById('reading-mode-btn');
const impositionModeBtn = document.getElementById('imposition-mode-btn');
const loadingOverlay = document.getElementById('loading-overlay');
let flipContainer = document.getElementById('page-flip-container');

// Handle File Upload
pdfUpload.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file && file.type === 'application/pdf') {
        const reader = new FileReader();
        reader.onload = async function () {
            const typedarray = new Uint8Array(this.result);
            loadPDF(typedarray);
        };
        reader.readAsArrayBuffer(file);
    }
});

async function loadPDF(data) {
    if (isProcessing) return;
    isProcessing = true;

    try {
        await resetAppState();

        // If data is a string (URL), check for common path issues
        if (typeof data === 'string') {
            if (data.startsWith('/Users/') || data.startsWith('C:\\')) {
                alert('Warning: Browsers cannot access absolute local paths like "' + data + '" for security reasons. \n\nPlease move the PDF into your project folder and use just the filename (e.g., ?pdf=mybooklet.pdf)');
                welcomeScreen.classList.remove('hidden');
                isProcessing = false;
                return;
            }
        }

        const loadingTask = (typeof data === 'string')
            ? pdfjsLib.getDocument(data)
            : pdfjsLib.getDocument({ data });

        pdfDoc = await loadingTask.promise;
        totalPdfPages = pdfDoc.numPages;

        // Detect Orientation from first page
        const firstPage = await pdfDoc.getPage(1);
        const viewport = firstPage.getViewport({ scale: 1.0 });
        isBookletLayout = viewport.width > viewport.height;

        // UI Adjustments
        if (!isBookletLayout) {
            currentViewMode = 'imposition'; // Standard full page rendering
            document.querySelector('.view-toggle').classList.add('hidden');
        } else {
            document.querySelector('.view-toggle').classList.remove('hidden');
        }

        welcomeScreen.classList.add('hidden');
        flipbookViewport.classList.remove('hidden');
        pageInfo.classList.remove('hidden');
        document.getElementById('external-labels').classList.remove('hidden');

        showLoading();
        await initFlipbook();
        hideLoading();
    } catch (err) {
        console.error('Error loading PDF: ', err);
        const msg = (typeof data === 'string')
            ? 'Failed to load PDF from URL: ' + data
            : 'Failed to load PDF file.';
        alert(msg);
        welcomeScreen.classList.remove('hidden');
        hideLoading();
    } finally {
        isProcessing = false;
    }
}

function showLoading() {
    loadingOverlay.classList.remove('hidden');
}

function hideLoading() {
    loadingOverlay.classList.add('hidden');
}

async function resetAppState() {
    if (pageFlip) {
        try {
            pageFlip.destroy();
        } catch (e) {
            console.warn('Error destroying PageFlip:', e);
        }
        pageFlip = null;
    }

    // Reset UI text immediately
    currentPageEl.textContent = '0';
    totalPagesEl.textContent = '0';
    const leftLabel = document.querySelector('.label-box.left-label');
    const rightLabel = document.querySelector('.label-box.right-label');
    if (leftLabel) {
        leftLabel.querySelector('.booklet-num').textContent = '';
        leftLabel.querySelector('.back-info').textContent = '';
        leftLabel.style.opacity = 0;
    }
    if (rightLabel) {
        rightLabel.querySelector('.booklet-num').textContent = '';
        rightLabel.querySelector('.back-info').textContent = '';
        rightLabel.style.opacity = 0;
    }

    // Nuclear Reset: Recreate the entire flip container to dump all internal state/listeners
    const oldContainer = document.getElementById('page-flip-container');
    if (oldContainer) {
        const parent = oldContainer.parentElement;
        oldContainer.remove();

        const newContainer = document.createElement('div');
        newContainer.id = 'page-flip-container';
        parent.appendChild(newContainer);
        flipContainer = newContainer;
    }

    bookletMap = {};
    pdfDoc = null;
    totalPdfPages = 0;
}

// Check for URL parameter
window.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const pdfUrl = urlParams.get('pdf');
    if (pdfUrl) {
        // Hide upload buttons
        document.querySelector('.btn-primary').classList.add('hidden');
        welcomeScreen.querySelector('.upload-zone').classList.add('hidden');

        loadPDF(pdfUrl);
    }
});

async function initFlipbook() {
    const isSplitting = isBookletLayout && currentViewMode === 'reading';
    const totalPagesToRender = isSplitting ? totalPdfPages * 2 : totalPdfPages;

    // Clear previous pages and canvases
    flipContainer.innerHTML = '';

    bookletMap = createBookletMap(totalPdfPages);

    // Get reference dimensions from page 1
    const refPage = await pdfDoc.getPage(1);
    const refViewport = refPage.getViewport({ scale: 2.0 });

    // In reading mode, each book-page is half a PDF page. In imposition/standard, it's the full thing.
    const pageWidth = isSplitting ? refViewport.width / 2 : refViewport.width;
    const pageHeight = refViewport.height;

    for (let b = 1; b <= totalPagesToRender; b++) {
        const pageDiv = document.createElement('div');
        pageDiv.className = 'page';

        const canvas = document.createElement('canvas');
        canvas.width = pageWidth;
        canvas.height = pageHeight;
        const ctx = canvas.getContext('2d');

        if (isSplitting) {
            const mapping = bookletMap[b];
            await renderBookletPageToCanvas(mapping.pdfIdx, mapping.side, canvas, ctx, 2.0);
        } else if (isBookletLayout) {
            // "Pages as printed" (imposition) for Booklet:
            // Group: Fronts (1, 3, 5...), then Backs (2, 4, 6...)
            const halfway = Math.ceil(totalPdfPages / 2);
            let pdfIdx;
            if (b <= halfway) {
                // First half of flipbook: fronts
                pdfIdx = (b * 2) - 1;
            } else {
                // Second half: backs
                pdfIdx = (b - halfway) * 2;
            }

            if (pdfIdx <= totalPdfPages) {
                await renderFullPdfPageToCanvas(pdfIdx, canvas, ctx, 2.0);
            } else {
                // Blank page if odd number of pages (though booklets usually have multiples of 4)
                ctx.fillStyle = 'white';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
        } else {
            // Standard Portrait: 1 canvas = 1 full PDF page
            await renderFullPdfPageToCanvas(b, canvas, ctx, 2.0);
        }

        pageDiv.appendChild(canvas);
        flipContainer.appendChild(pageDiv);
    }

    // Initialize PageFlip with explicit viewport bounds
    const vh = window.innerHeight;
    const headerHeight = document.querySelector('header').offsetHeight || 80;
    const footerHeight = document.querySelector('footer').offsetHeight || 60;
    const availableHeight = vh - headerHeight - footerHeight - 100; // 100px safety margin

    const containerWidth = document.getElementById('book-container').clientWidth || 1000;

    // Desired page ratio (Portrait is roughly 1:1.41, same but inverted ratio)
    const ratio = pageHeight / pageWidth;
    const labelAreaHeight = 70; // Hardcoded for calculation

    const isSinglePageMode = !isSplitting; // In printed view or standard portrait, show 1 page

    let bookWidth = (refViewport.width > refViewport.height && !isSinglePageMode)
        ? Math.min(500, (containerWidth / 2) - 40)
        : Math.min(600, containerWidth - 40);

    let canvasHeight = bookWidth * ratio;

    // Scale down if total height exceeds available space
    if (canvasHeight + labelAreaHeight > availableHeight) {
        canvasHeight = availableHeight - labelAreaHeight;
        bookWidth = canvasHeight / ratio;
    }

    const bookHeight = canvasHeight + labelAreaHeight;

    pageFlip = new St.PageFlip(flipContainer, {
        width: Math.floor(bookWidth),
        height: Math.floor(bookHeight),
        size: 'fixed',
        minWidth: 200,
        maxWidth: 1500,
        minHeight: 300,
        maxHeight: 2000,
        maxShadowOpacity: 0.5,
        showCover: !isSinglePageMode, // Cover behavior only for spreads
        mobileScrollSupport: false,
        useMouseEvents: true,
        clickEventForward: true,
        orientation: isSinglePageMode ? 'portrait' : 'landscape'
    });

    // Wait a frame to ensure DOM is ready
    await new Promise(res => requestAnimationFrame(res));

    // CRITICAL: Scope querySelectorAll to flipContainer to avoid picking up old instances
    const pages = flipContainer.querySelectorAll('.page');
    if (pages.length > 0) {
        pageFlip.loadFromHTML(pages);
    } else {
        console.error('No pages found in flipContainer to load!');
    }

    // Update Page Info
    totalPagesEl.textContent = pageFlip.getPageCount();
    currentPageEl.textContent = pageFlip.getCurrentPageIndex() + 1;

    // Initial Sync
    updatePageLabels();

    // Events
    pageFlip.on('flip', (e) => {
        currentPageEl.textContent = e.data + 1;
        updatePageLabels();
        updateNavButtons();
    });

    // Handle orientation/size changes
    pageFlip.on('update', (e) => {
        totalPagesEl.textContent = pageFlip.getPageCount();
        updatePageLabels();
        updateNavButtons();
    });

    updateNavButtons();
}

function updatePageLabels() {
    if (!pageFlip) return;

    const pageIndex = pageFlip.getCurrentPageIndex();
    const total = pageFlip.getPageCount();
    const orient = pageFlip.getOrientation();

    const leftBox = document.querySelector('.label-box.left-label');
    const rightBox = document.querySelector('.label-box.right-label');

    const updateBox = (box, idx) => {
        if (idx === null || idx < 0 || idx >= total) {
            box.style.opacity = 0;
            return;
        }
        const b = idx + 1;
        box.querySelector('.booklet-num').textContent = (isBookletLayout && currentViewMode === 'reading') ? `Page ${b}` : `Sheet ${b}`;

        if (isBookletLayout) {
            if (currentViewMode === 'reading') {
                const mapping = bookletMap[b];
                if (mapping) {
                    const sheetNum = Math.ceil(mapping.pdfIdx / 2);
                    const isFront = mapping.pdfIdx % 2 !== 0;
                    const passStr = isFront ? "First Pass (Front)" : "Second Pass (Back)";
                    box.querySelector('.back-info').textContent = `Sheet ${sheetNum}, ${passStr}`;
                }
            } else {
                // Printed View (formerly Imposition): 
                // First half are fronts, second half are backs
                const halfway = Math.ceil(totalPdfPages / 2);
                const isFront = b <= halfway;
                const sheetNum = isFront ? b : b - halfway;
                const passStr = isFront ? "First Pass (Front)" : "Second Pass (Back)";
                box.querySelector('.booklet-num').textContent = `Sheet ${sheetNum}`;
                box.querySelector('.back-info').textContent = `${passStr}`;
            }
        } else {
            // Standard Portrait PDF
            box.querySelector('.booklet-num').textContent = `Page ${b}`;
            box.querySelector('.back-info').textContent = `Standard View`;
        }
        box.style.opacity = 1;
    };

    const labelContainer = document.getElementById('external-labels');

    if (orient === 'portrait') {
        updateBox(leftBox, pageIndex);
        rightBox.style.opacity = 0;
        labelContainer.style.justifyContent = 'center';
        leftBox.style.width = '100%';
        leftBox.style.maxWidth = '500px';
    } else {
        leftBox.style.maxWidth = 'none';

        if (pageIndex === 0) { // Front Cover
            updateBox(leftBox, null);
            updateBox(rightBox, 0);
            labelContainer.style.justifyContent = 'center';
            rightBox.style.width = '100%';
            rightBox.style.maxWidth = '500px';
        } else if (pageIndex === total - 1) { // Back Cover
            updateBox(leftBox, total - 1);
            updateBox(rightBox, null);
            labelContainer.style.justifyContent = 'center';
            leftBox.style.width = '100%';
            leftBox.style.maxWidth = '500px';
        } else {
            // Spread
            labelContainer.style.justifyContent = 'space-between';
            leftBox.style.width = '48%';
            rightBox.style.width = '48%';
            updateBox(leftBox, pageIndex);
            updateBox(rightBox, pageIndex + 1);
        }
    }
}

function createBookletMap(N) {
    const T = N * 2;
    const map = {};
    for (let p = 1; p <= N; p++) {
        const s = Math.ceil(p / 2);
        if (p % 2 !== 0) { // Front (PDF 1, 3, 5...)
            map[T - (s - 1) * 2] = { pdfIdx: p, side: 'left' };
            map[1 + (s - 1) * 2] = { pdfIdx: p, side: 'right' };
        } else { // Back (PDF 2, 4, 6...)
            map[2 + (s - 1) * 2] = { pdfIdx: p, side: 'left' };
            map[(T - 1) - (s - 1) * 2] = { pdfIdx: p, side: 'right' };
        }
    }
    return map;
}

async function renderBookletPageToCanvas(pdfIdx, side, canvas, ctx, scale) {
    const page = await pdfDoc.getPage(pdfIdx);
    const viewport = page.getViewport({ scale });

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = viewport.width;
    tempCanvas.height = viewport.height;
    const tempCtx = tempCanvas.getContext('2d');

    await page.render({ canvasContext: tempCtx, viewport }).promise;

    const halfWidth = viewport.width / 2;
    const sx = side === 'left' ? 0 : halfWidth;

    ctx.drawImage(tempCanvas, sx, 0, halfWidth, viewport.height, 0, 0, canvas.width, canvas.height);
}

async function renderFullPdfPageToCanvas(pdfIdx, canvas, ctx, scale) {
    const page = await pdfDoc.getPage(pdfIdx);
    const viewport = page.getViewport({ scale });
    await page.render({ canvasContext: ctx, viewport }).promise;
}

function updateNavButtons() {
    if (!pageFlip) return;
    prevBtn.disabled = pageFlip.getCurrentPageIndex() <= 0;
    nextBtn.disabled = pageFlip.getCurrentPageIndex() >= pageFlip.getPageCount() - 1;
}

// Navigation
prevBtn.addEventListener('click', () => pageFlip.flipPrev());
nextBtn.addEventListener('click', () => pageFlip.flipNext());

// Keyboard
document.addEventListener('keydown', (e) => {
    if (!pageFlip) return;
    if (e.key === 'ArrowLeft') pageFlip.flipPrev();
    if (e.key === 'ArrowRight') pageFlip.flipNext();
});

// View Toggle
readingModeBtn.addEventListener('click', () => {
    if (currentViewMode === 'reading' || isProcessing) return;
    currentViewMode = 'reading';
    readingModeBtn.classList.add('active');
    impositionModeBtn.classList.remove('active');
    initFlipbook();
});

impositionModeBtn.addEventListener('click', () => {
    if (currentViewMode === 'imposition' || isProcessing) return;
    currentViewMode = 'imposition';
    impositionModeBtn.classList.add('active');
    readingModeBtn.classList.remove('active');
    initFlipbook();
});

window.addEventListener('resize', () => {
    if (pageFlip) {
        const containerWidth = document.getElementById('book-container').clientWidth;
        const initialWidth = Math.min(600, containerWidth / 2);
        // pageFlip.updateDimensions is handled by size: 'stretch' usually,
        // but it might need manual trigger if layout changes.
    }
});
