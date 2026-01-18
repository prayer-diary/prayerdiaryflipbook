const pdfjsLib = window['pdfjs-dist/build/pdf'];
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

let pdfDoc = null;
let totalPdfPages = 0;
let pageFlip = null;
let isProcessing = false;
let bookletMap = {};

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
const flipContainer = document.getElementById('page-flip-container');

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
        pdfDoc = await pdfjsLib.getDocument(data).promise;
        totalPdfPages = pdfDoc.numPages;

        welcomeScreen.classList.add('hidden');
        flipbookViewport.classList.remove('hidden');
        pageInfo.classList.remove('hidden');
        document.getElementById('external-labels').classList.remove('hidden');

        await initFlipbook();
    } catch (err) {
        console.error('Error loading PDF: ', err);
        alert('Failed to load PDF.');
    } finally {
        isProcessing = false;
    }
}

async function initFlipbook() {
    // Clear previous pages
    flipContainer.innerHTML = '';
    if (pageFlip) {
        pageFlip.destroy();
    }

    const T = totalPdfPages * 2;
    bookletMap = createBookletMap(totalPdfPages);

    // We need to render all pages to canvases
    // To keep it simple and high quality, we'll create a list of page objects
    const pagesData = [];

    // Get reference dimensions from page 1
    const refPage = await pdfDoc.getPage(1);
    const refViewport = refPage.getViewport({ scale: 2.0 }); // High res for canvas
    const pageWidth = refViewport.width / 2;
    const pageHeight = refViewport.height;

    for (let b = 1; b <= T; b++) {
        const mapping = bookletMap[b];
        const pageDiv = document.createElement('div');
        pageDiv.className = 'page';

        const canvas = document.createElement('canvas');
        canvas.width = pageWidth;
        canvas.height = pageHeight;
        const ctx = canvas.getContext('2d');

        // Render PDF half to canvas
        await renderBookletPageToCanvas(mapping.pdfIdx, mapping.side, canvas, ctx, 2.0);

        pageDiv.appendChild(canvas);
        flipContainer.appendChild(pageDiv);
    }

    // Initialize PageFlip with explicit viewport bounds
    const vh = window.innerHeight;
    const headerHeight = document.querySelector('header').offsetHeight || 80;
    const footerHeight = document.querySelector('footer').offsetHeight || 60;
    const availableHeight = vh - headerHeight - footerHeight - 100; // 100px safety margin

    const containerWidth = document.getElementById('book-container').clientWidth || 1000;

    // Desired page ratio (A5 is roughly 1:1.41)
    const ratio = pageHeight / pageWidth;
    const labelAreaHeight = 70; // Hardcoded for calculation

    let bookWidth = Math.min(500, (containerWidth / 2) - 40);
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
        size: 'fixed', // Fixed size is more reliable for proofreading
        minWidth: 200,
        maxWidth: 1000,
        minHeight: 300,
        maxHeight: 1500,
        maxShadowOpacity: 0.5,
        showCover: true,
        mobileScrollSupport: false,
        useMouseEvents: true,
        clickEventForward: true
    });

    pageFlip.loadFromHTML(document.querySelectorAll('.page'));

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
        box.querySelector('.booklet-num').textContent = `Page ${b}`;

        const mapping = bookletMap[b];
        if (mapping) {
            const sheetNum = Math.ceil(mapping.pdfIdx / 2);
            const isFront = mapping.pdfIdx % 2 !== 0;
            const passStr = isFront ? "First Pass (Front)" : "Second Pass (Back)";
            box.querySelector('.back-info').textContent = `Sheet ${sheetNum}, ${passStr}`;
        }
        box.style.opacity = 1;
    };

    if (orient === 'portrait') {
        updateBox(leftBox, pageIndex);
        rightBox.style.opacity = 0;
        leftBox.style.width = '1000px';
        leftBox.style.maxWidth = '100%';
    } else {
        leftBox.style.width = '45%';
        leftBox.style.maxWidth = 'none';

        if (pageIndex === 0) { // Front Cover
            updateBox(leftBox, null);
            updateBox(rightBox, 0);
        } else if (pageIndex === total - 1) { // Back Cover
            updateBox(leftBox, total - 1);
            updateBox(rightBox, null);
        } else {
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

// View Toggle (Placeholder - Reading mode is now much better, imposition view might need its own PageFlip config or different rendering)
readingModeBtn.addEventListener('click', () => {
    readingModeBtn.classList.add('active');
    impositionModeBtn.classList.remove('active');
    // For now, staying in reading mode since it's the focus
});

impositionModeBtn.addEventListener('click', () => {
    alert('Imposition View is currently disabled while using the advanced Page-Flip engine. Refresh to switch modes if needed.');
});

window.addEventListener('resize', () => {
    if (pageFlip) {
        const containerWidth = document.getElementById('book-container').clientWidth;
        const initialWidth = Math.min(600, containerWidth / 2);
        // pageFlip.updateDimensions is handled by size: 'stretch' usually,
        // but it might need manual trigger if layout changes.
    }
});
