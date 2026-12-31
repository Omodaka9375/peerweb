var g_startOffset = null;
var g_selectedPiece = null;
var moveNumber = 1;

var g_allMoves = [];
var g_moveTexts = [];
var g_playerWhite = true; // human plays white
var g_flipped = false; // board orientation: black at the bottom
var g_changingFen = false;
var g_analyzing = false;
var g_thinking = false;

var g_uiBoard;
var g_cellSize = 45;

var FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/* ---------------------------------------------------------------- helpers */

function pieceClassName(piece) {
    var name = null;
    switch (piece & 0x7) {
        case piecePawn:
            name = 'pawn';
            break;
        case pieceKnight:
            name = 'knight';
            break;
        case pieceBishop:
            name = 'bishop';
            break;
        case pieceRook:
            name = 'rook';
            break;
        case pieceQueen:
            name = 'queen';
            break;
        case pieceKing:
            name = 'king';
            break;
    }
    if (name === null) return null;
    return 'piece piece-' + name + '-' + (piece & 0x8 ? 'white' : 'black');
}

function currentTable() {
    return document.querySelector('#board table');
}

function refreshCellSize() {
    var table = currentTable();
    if (!table) return;
    var width = table.getBoundingClientRect().width;
    if (width > 0) g_cellSize = width / 8;
}

/* visual index (0..7, 0 = top row of the screen) -> board row/col */
function visualToBoardRow(row) {
    return g_flipped ? 7 - row : row;
}
function visualToBoardCol(col) {
    return g_flipped ? 7 - col : col;
}
function boardToVisualRow(row) {
    return g_flipped ? 7 - row : row;
}
function boardToVisualCol(col) {
    return g_flipped ? 7 - col : col;
}

function squareName(boardRow, boardCol) {
    return FILES[boardCol] + (8 - boardRow);
}

function humanToMove() {
    var whiteToMove = g_toMove == colorWhite;
    return whiteToMove === g_playerWhite;
}

/* -------------------------------------------------------------- rendering */

function drawCoords() {
    if (!g_uiBoard) return;
    for (var y = 0; y < 8; y++) {
        for (var x = 0; x < 8; x++) {
            var cell = g_uiBoard[y * 8 + x];
            if (!cell) continue;
            var old = cell.querySelectorAll('.coord');
            for (var i = 0; i < old.length; i++) old[i].remove();
            if (x === 0) {
                var rank = document.createElement('span');
                rank.className = 'coord coord-rank';
                rank.textContent = 8 - visualToBoardRow(y);
                cell.appendChild(rank);
            }
            if (y === 7) {
                var file = document.createElement('span');
                file.className = 'coord coord-file';
                file.textContent = FILES[visualToBoardCol(x)];
                cell.appendChild(file);
            }
        }
    }
}

function renderMoveList() {
    var list = document.getElementById('moveList');
    if (!list) return;
    if (g_moveTexts.length === 0) {
        list.innerHTML = '<div class="moves-empty">No moves yet</div>';
        return;
    }
    var html = '';
    for (var i = 0; i < g_moveTexts.length; i += 2) {
        html +=
            '<div class="move-row"><span class="move-num">' +
            (i / 2 + 1) +
            '.</span><span>' +
            g_moveTexts[i] +
            '</span><span>' +
            (g_moveTexts[i + 1] || '') +
            '</span></div>';
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
}

function clearCellMarks() {
    if (!g_uiBoard) return;
    for (var i = 0; i < g_uiBoard.length; i++) {
        g_uiBoard[i].classList.remove('is-last', 'is-check', 'is-target', 'is-capture');
    }
}

function highlightLastMove() {
    var move = g_allMoves.length ? g_allMoves[g_allMoves.length - 1] : null;
    if (move == null) return;
    paintMove(move, 'is-last');
}

function paintMove(move, cls) {
    var fromRow = ((move >> 4) & 0xf) - 2;
    var fromCol = (move & 0xf) - 4;
    var toRow = ((move >> 12) & 0xf) - 2;
    var toCol = ((move >> 8) & 0xf) - 4;
    var fromCell = g_uiBoard[boardToVisualRow(fromRow) * 8 + boardToVisualCol(fromCol)];
    var toCell = g_uiBoard[boardToVisualRow(toRow) * 8 + boardToVisualCol(toCol)];
    if (fromCell) fromCell.classList.add(cls);
    if (toCell) toCell.classList.add(cls);
}

function markLastMove() {
    clearCellMarks();
    highlightLastMove();
    markCheck();
}

function markCheck() {
    if (!isSideInCheck()) return;
    var kingSq = g_pieceList[(g_toMove | pieceKing) << 4];
    if (!kingSq) return;
    var row = (kingSq >> 4) - 2;
    var col = (kingSq & 0xf) - 4;
    var cell = g_uiBoard[boardToVisualRow(row) * 8 + boardToVisualCol(col)];
    if (cell) cell.classList.add('is-check');
}

function clearSelection() {
    if (g_selectedPiece) g_selectedPiece.classList.remove('is-selected');
    g_selectedPiece = null;
    if (g_uiBoard) {
        for (var i = 0; i < g_uiBoard.length; i++) {
            g_uiBoard[i].classList.remove('is-target', 'is-capture');
        }
    }
}

/* ---------------------------------------------------------------- status */

function isSideInCheck() {
    var kingSq = g_pieceList[(g_toMove | pieceKing) << 4];
    if (!kingSq) return false;
    return IsSquareAttackable(kingSq, 8 - g_toMove);
}

function refreshStatus() {
    var status = document.getElementById('statusText');
    if (!status) return;

    var whiteToMove = g_toMove == colorWhite;
    var moves = GenerateValidMoves();
    var inCheck = isSideInCheck();
    var sideName = whiteToMove ? 'White' : 'Black';

    if (moves.length === 0) {
        status.textContent = inCheck ? 'Checkmate - ' + (whiteToMove ? 'Black' : 'White') + ' wins' : 'Stalemate - draw';
        return;
    }
    if (inCheck) {
        status.textContent = sideName + ' is in check';
        return;
    }
    if (g_thinking) {
        status.textContent = 'Engine is thinking...';
        return;
    }
    status.textContent = sideName + ' to move';
}

function setThinking(value) {
    g_thinking = value;
    var badge = document.getElementById('thinkingBadge');
    if (badge) badge.classList.toggle('is-on', value);
}

function UpdatePVDisplay(pv) {
    if (pv != null) {
        var output = document.getElementById('output');
        if (!output) return;
        output.textContent = pv;
    }
}

/* ------------------------------------------------------------- game flow */

function UINewGame() {
    moveNumber = 1;
    g_allMoves = [];
    g_moveTexts = [];
    clearSelection();
    setThinking(false);

    var pgnTextBox = document.getElementById('PgnTextBox');
    if (pgnTextBox) pgnTextBox.value = '';

    EnsureAnalysisStopped();
    ResetGame();
    if (InitializeBackgroundEngine()) {
        g_backgroundEngine.postMessage('go');
    }
    UpdatePVDisplay('');

    RedrawBoard();
    renderMoveList();
    refreshStatus();

    if (engineToMove()) SearchAndRedraw();
}

function engineToMove() {
    return !humanToMove();
}

function EnsureAnalysisStopped() {
    if (g_analyzing && g_backgroundEngine != null) {
        g_backgroundEngine.terminate();
        g_backgroundEngine = null;
    }
}

function UIAnalyzeToggle() {
    if (InitializeBackgroundEngine()) {
        if (!g_analyzing) {
            g_backgroundEngine.postMessage('analyze');
        } else {
            EnsureAnalysisStopped();
        }
        g_analyzing = !g_analyzing;
        var link = document.getElementById('AnalysisToggleLink');
        if (link) {
            link.innerText = g_analyzing ? 'Analysis: On' : 'Analysis: Off';
            link.classList.toggle('is-on', g_analyzing);
        }
    } else {
        alert('Your browser needs web workers for engine analysis.');
    }
}

function UIChangeFEN() {
    if (g_changingFen) return;
    var fenTextBox = document.getElementById('FenTextBox');
    var result = InitializeFromFen(fenTextBox.value);
    if (result.length != 0) {
        UpdatePVDisplay(result);
        return;
    }
    UpdatePVDisplay('');

    g_allMoves = [];
    g_moveTexts = [];
    moveNumber = 1;
    clearSelection();

    EnsureAnalysisStopped();
    g_playerWhite = !!g_toMove;
    if (InitializeBackgroundEngine()) {
        g_backgroundEngine.postMessage('position ' + GetFen());
    }
    syncSideSelect();

    RedrawBoard();
    renderMoveList();
    refreshStatus();
}

function syncSideSelect() {
    var select = document.getElementById('sideSelect');
    if (select) select.value = g_playerWhite ? 'white' : 'black';
}

function UIChangeStartPlayer() {
    var select = document.getElementById('sideSelect');
    if (select) g_playerWhite = select.value === 'white';
    clearSelection();
    RedrawBoard();
    markLastMove();
    refreshStatus();
    if (engineToMove() && g_allMoves.length >= 0) SearchAndRedraw();
}

function UIFlipBoard() {
    g_flipped = !g_flipped;
    clearSelection();
    RedrawBoard();
    markLastMove();
    refreshStatus();
}

function UpdatePgnTextBox(move) {
    var san = GetMoveSAN(move);
    g_moveTexts.push(san);
    renderMoveList();

    var pgnTextBox = document.getElementById('PgnTextBox');
    if (!pgnTextBox) return;
    if (g_toMove != 0) {
        pgnTextBox.value += moveNumber + '. ';
        moveNumber++;
    }
    pgnTextBox.value += san + ' ';
}

function UIChangeTimePerMove() {
    var timePerMove = document.getElementById('TimePerMove');
    if (!timePerMove) return;
    var value = parseInt(timePerMove.value, 10);
    if (isNaN(value) || value < 0) value = 0;
    g_timeout = value;
}

function FinishMove(bestMove, value, timeTaken, ply) {
    setThinking(false);
    if (bestMove != null) {
        UIPlayMove(bestMove, BuildPVMessage(bestMove, value, timeTaken, ply));
    } else {
        refreshStatus();
    }
}

function UIPlayMove(move, pv) {
    UpdatePgnTextBox(move);

    g_allMoves[g_allMoves.length] = move;
    MakeMove(move);

    UpdatePVDisplay(pv);

    UpdateFromMove(move);
    markLastMove();
    refreshStatus();
}

function UIUndoMove() {
    if (g_allMoves.length == 0) return;

    if (g_backgroundEngine != null) {
        g_backgroundEngine.terminate();
        g_backgroundEngine = null;
    }
    setThinking(false);
    clearSelection();

    UnmakeMove(g_allMoves[g_allMoves.length - 1]);
    g_allMoves.pop();
    g_moveTexts.pop();

    if (g_playerWhite != !!g_toMove && g_allMoves.length != 0) {
        UnmakeMove(g_allMoves[g_allMoves.length - 1]);
        g_allMoves.pop();
        g_moveTexts.pop();
    }

    moveNumber = Math.ceil(g_moveTexts.length / 2) + 1;
    if (moveNumber < 1) moveNumber = 1;

    var pgnTextBox = document.getElementById('PgnTextBox');
    if (pgnTextBox) {
        var rebuilt = '';
        for (var i = 0; i < g_moveTexts.length; i++) {
            if (i % 2 === 0) rebuilt += i / 2 + 1 + '. ';
            rebuilt += g_moveTexts[i] + ' ';
        }
        pgnTextBox.value = rebuilt;
    }

    RedrawBoard();
    renderMoveList();
    refreshStatus();
}

function SearchAndRedraw() {
    if (g_analyzing) {
        EnsureAnalysisStopped();
        InitializeBackgroundEngine();
        if (g_backgroundEngine) {
            g_backgroundEngine.postMessage('position ' + GetFen());
            g_backgroundEngine.postMessage('analyze');
        }
        return;
    }

    setThinking(true);
    if (InitializeBackgroundEngine()) {
        g_backgroundEngine.postMessage('search ' + g_timeout);
    } else {
        setThinking(false);
        Search(FinishMove, 99, null);
    }
    refreshStatus();
}

var g_backgroundEngineValid = true;
var g_backgroundEngine;

function InitializeBackgroundEngine() {
    if (!g_backgroundEngineValid) return false;

    if (g_backgroundEngine == null) {
        try {
            g_backgroundEngine = new Worker('garbochess.js');
            g_backgroundEngine.onmessage = function (e) {
                if (e.data.match('^pv') == 'pv') {
                    UpdatePVDisplay(e.data.substr(3, e.data.length - 3));
                } else if (e.data.match('^message') == 'message') {
                    EnsureAnalysisStopped();
                    setThinking(false);
                    UpdatePVDisplay(e.data.substr(8, e.data.length - 8));
                } else {
                    setThinking(false);
                    UIPlayMove(GetMoveFromString(e.data), null);
                }
            };
            g_backgroundEngine.onerror = function (e) {
                setThinking(false);
                UpdatePVDisplay('Engine error: ' + (e && e.message ? e.message : e));
            };
            g_backgroundEngine.postMessage('position ' + GetFen());
        } catch (error) {
            g_backgroundEngineValid = false;
        }
    }

    return g_backgroundEngineValid;
}

function UpdateFromMove(move) {
    var fromX = (move & 0xf) - 4;
    var fromY = ((move >> 4) & 0xf) - 2;
    var toX = ((move >> 8) & 0xf) - 4;
    var toY = ((move >> 12) & 0xf) - 2;

    if (
        (move & moveflagCastleKing) ||
        (move & moveflagCastleQueen) ||
        (move & moveflagEPC) ||
        (move & moveflagPromotion)
    ) {
        RedrawPieces();
        return;
    }

    var fromCell = g_uiBoard[boardToVisualRow(fromY) * 8 + boardToVisualCol(fromX)];
    var toCell = g_uiBoard[boardToVisualRow(toY) * 8 + boardToVisualCol(toX)];
    var wrap = fromCell ? fromCell.querySelector('.piece-wrap') : null;
    if (!wrap) {
        RedrawPieces();
        return;
    }
    var existing = toCell.querySelector('.piece-wrap');
    if (existing) existing.remove();
    toCell.appendChild(wrap);
}

function RedrawPieces() {
    for (var y = 0; y < 8; ++y) {
        for (var x = 0; x < 8; ++x) {
            var td = g_uiBoard[y * 8 + x];
            while (td.firstChild) td.removeChild(td.firstChild);
            var boardRow = visualToBoardRow(y);
            var boardCol = visualToBoardCol(x);
            var piece = g_board[(boardRow + 2) * 0x10 + boardCol + 4];
            var className = pieceClassName(piece);

            if (className != null) {
                var wrap = document.createElement('div');
                wrap.className = 'piece-wrap';
                var img = document.createElement('div');
                img.className = className;
                wrap.appendChild(img);
                td.appendChild(wrap);
            }
        }
    }
    drawCoords();
}

function RedrawBoard() {
    var div = document.getElementById('board');
    if (!div) return;

    var table = document.createElement('table');
    table.cellPadding = '0px';
    table.cellSpacing = '0px';
    table.className = 'no-highlight board-grid';

    var tbody = document.createElement('tbody');
    g_uiBoard = [];

    for (var y = 0; y < 8; ++y) {
        var tr = document.createElement('tr');
        for (var x = 0; x < 8; ++x) {
            var td = document.createElement('td');
            td.className = (y ^ x) & 1 ? 'sq-dark' : 'sq-light';
            td.setAttribute('data-square', squareName(visualToBoardRow(y), visualToBoardCol(x)));
            tr.appendChild(td);
            g_uiBoard[y * 8 + x] = td;
        }
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);

    while (div.firstChild) div.removeChild(div.firstChild);
    div.appendChild(table);

    RedrawPieces();
    refreshCellSize();
    markLastMove();
    markCheck();
    refreshStatus();

    g_changingFen = true;
    document.getElementById('FenTextBox').value = GetFen();
    g_changingFen = false;
}

/* ----------------------------------------------------------- interaction */

var g_drag = null;

function squareFromPoint(clientX, clientY) {
    var table = currentTable();
    if (!table) return null;
    refreshCellSize();
    var rect = table.getBoundingClientRect();
    var x = Math.floor((clientX - rect.left) / g_cellSize);
    var y = Math.floor((clientY - rect.top) / g_cellSize);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return { x: x, y: y };
}

function legalMovesFrom(boardRow, boardCol) {
    var moves = GenerateValidMoves();
    var fromSq = MakeSquare(boardRow, boardCol);
    var out = [];
    for (var i = 0; i < moves.length; i++) {
        if ((moves[i] & 0xff) == fromSq) out.push(moves[i]);
    }
    return out;
}

function showTargets(moves, fromRow, fromCol) {
    var seen = {};
    for (var i = 0; i < moves.length; i++) {
        var toRow = ((moves[i] >> 12) & 0xf) - 2;
        var toCol = ((moves[i] >> 8) & 0xf) - 4;
        var key = toRow + ':' + toCol;
        if (seen[key]) continue;
        seen[key] = true;
        var cell = g_uiBoard[boardToVisualRow(toRow) * 8 + boardToVisualCol(toCol)];
        if (!cell) continue;
        var capture =
            g_board[(toRow + 2) * 0x10 + toCol + 4] != 0 || (moves[i] & moveflagEPC) != 0;
        cell.classList.add(capture ? 'is-capture' : 'is-target');
    }
}

function selectSquare(x, y) {
    var table = currentTable();
    if (!table) return null;
    var boardRow = visualToBoardRow(y);
    var boardCol = visualToBoardCol(x);
    var cell = g_uiBoard[y * 8 + x];
    if (!cell) return null;

    var moves = legalMovesFrom(boardRow, boardCol);
    if (moves.length === 0) return null;

    var wrap = cell.querySelector('.piece-wrap');
    if (!wrap) return null;

    clearSelection();
    g_selectedPiece = wrap;
    wrap.classList.add('is-selected');
    showTargets(moves, boardRow, boardCol);

    return { row: boardRow, col: boardCol, moves: moves, cell: cell, wrap: wrap };
}

function playSelectedMove(targetX, targetY) {
    if (!g_selectedPiece) return false;
    var table = currentTable();
    if (!table) return false;

    var cell = g_uiBoard[targetY * 8 + targetX];
    if (!cell) return false;
    if (!cell.classList.contains('is-target') && !cell.classList.contains('is-capture')) return false;

    /* find the move from the selected piece's square to the clicked square */
    var selectedCell = g_selectedPiece.parentElement;
    var fromRow = -1;
    var fromCol = -1;
    for (var i = 0; i < g_uiBoard.length; i++) {
        if (g_uiBoard[i] === selectedCell) {
            fromRow = visualToBoardRow(Math.floor(i / 8));
            fromCol = visualToBoardCol(i % 8);
            break;
        }
    }
    if (fromRow < 0) return false;

    var toRow = visualToBoardRow(targetY);
    var toCol = visualToBoardCol(targetX);

    var moves = legalMovesFrom(fromRow, fromCol);
    var chosen = null;
    var queenPromotion = null;
    for (var j = 0; j < moves.length; j++) {
        var mRow = ((moves[j] >> 12) & 0xf) - 2;
        var mCol = ((moves[j] >> 8) & 0xf) - 4;
        if (mRow === toRow && mCol === toCol) {
            if (chosen === null) chosen = moves[j];
            if (moves[j] & moveflagPromotion && moves[j] & moveflagPromoteQueen) queenPromotion = moves[j];
        }
    }
    if (chosen === null) return false;
    chosen = queenPromotion || chosen;

    makeHumanMove(chosen);
    return true;
}

function makeHumanMove(move) {
    clearSelection();
    UpdatePgnTextBox(move);

    if (InitializeBackgroundEngine()) {
        g_backgroundEngine.postMessage(FormatMove(move));
    }

    g_allMoves[g_allMoves.length] = move;
    MakeMove(move);

    UpdateFromMove(move);
    markLastMove();

    var fenBox = document.getElementById('FenTextBox');
    if (fenBox) {
        g_changingFen = true;
        fenBox.value = GetFen();
        g_changingFen = false;
    }

    refreshStatus();
    setTimeout(function () {
        SearchAndRedraw();
    }, 0);
}

function onBoardPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (g_thinking || !humanToMove()) {
        clearSelection();
        return;
    }
    var sq = squareFromPoint(e.clientX, e.clientY);
    if (!sq) return;

    /* if something is selected and this square is a legal target, play the move */
    if (g_selectedPiece) {
        if (playSelectedMove(sq.x, sq.y)) {
            e.preventDefault();
            return;
        }
    }

    var info = selectSquare(sq.x, sq.y);
    if (!info) {
        clearSelection();
        return;
    }

    e.preventDefault();
    startDrag(e, info);
}

function startDrag(e, info) {
    var table = currentTable();
    if (!table) return;
    var rect = table.getBoundingClientRect();
    var ghost = document.createElement('div');
    ghost.className = info.wrap.firstChild.className + ' drag-ghost';
    ghost.style.width = g_cellSize + 'px';
    ghost.style.height = g_cellSize + 'px';
    ghost.style.left = rect.left + info.col * g_cellSize + 'px';
    ghost.style.top = rect.top + info.row * g_cellSize + 'px';
    document.body.appendChild(ghost);
    info.wrap.classList.add('is-dragging');

    g_drag = {
        info: info,
        ghost: ghost,
        startX: e.clientX,
        startY: e.clientY,
        moved: false
    };
}

function onPointerMove(e) {
    if (!g_drag) return;
    var dx = e.clientX - g_drag.startX;
    var dy = e.clientY - g_drag.startY;
    if (!g_drag.moved && Math.abs(dx) + Math.abs(dy) > 5) g_drag.moved = true;
    if (!g_drag.moved) return;

    var table = currentTable();
    if (!table) return;
    var rect = table.getBoundingClientRect();
    g_drag.ghost.style.left = e.clientX - g_cellSize / 2 + 'px';
    g_drag.ghost.style.top = e.clientY - g_cellSize / 2 + 'px';
}

function onPointerUp(e) {
    if (!g_drag) return;
    var drag = g_drag;
    g_drag = null;
    drag.info.wrap.classList.remove('is-dragging');
    drag.ghost.remove();

    if (!drag.moved) {
        /* a plain click: keep the selection (click-to-move) */
        return;
    }

    var sq = squareFromPoint(e.clientX, e.clientY);
    if (sq) playSelectedMove(sq.x, sq.y);
}

/* ------------------------------------------------------------------ init */

function initBoardUi() {
    var board = document.getElementById('board');
    if (!board) return;

    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', function () {
        if (g_drag) {
            g_drag.info.wrap.classList.remove('is-dragging');
            g_drag.ghost.remove();
            g_drag = null;
        }
    });

    board.addEventListener('pointerdown', onBoardPointerDown);
    board.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        clearSelection();
    });

    var newGame = document.getElementById('newGameButton');
    if (newGame)
        newGame.addEventListener('click', function () {
            UINewGame();
        });
    var undo = document.getElementById('undoButton');
    if (undo)
        undo.addEventListener('click', function () {
            UIUndoMove();
        });
    var flip = document.getElementById('flipButton');
    if (flip)
        flip.addEventListener('click', function () {
            UIFlipBoard();
        });

    var analysis = document.getElementById('AnalysisToggleLink');
    if (analysis)
        analysis.addEventListener('click', function () {
            UIAnalyzeToggle();
        });

    window.addEventListener('resize', refreshCellSize);

    UIChangeTimePerMove();
    syncSideSelect();
    UINewGame();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBoardUi);
} else {
    initBoardUi();
}
