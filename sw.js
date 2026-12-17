// Mô-đun luật & giao diện Ô Ăn Quan (v47 - đồng bộ đầy đủ theo mẫu):
// - Bàn 12 ô: 0 (Quan trên / Trái), 1..5 (5 ô dân bên 1), 6 (Quan dưới / Phải), 7..11 (5 ô dân bên 2)
// - Hết hàng dân bên mình:
//   * Quân trữ >= 5: tự động rải mỗi ô dân bên mình 1 quân
//   * 0 < Quân trữ < 5: đánh sáng 2 ô sát ô Quan; khi chọn 1 trong 2 ô, rải lần lượt từng quân từ ô đó dọc theo hàng (orderedRow)
//   * Quân trữ == 0: giữ nguyên số cờ Quan (quanCount), vay 5 quân từ đối thủ; nếu đối thủ không đủ 5 quân thì kết thúc ván và tính điểm
// - Ăn quân: ưu tiên trả nợ đối thủ trước, phần dư mới cộng vào kho trữ; ô Quan chỉ được ăn nếu số quân ngoài chính con quan >= 5, nếu < 5 thì không được ăn và tính là cụt đường
// - Điểm cuối ván: scores - debt + quanCount * QUAN_PIECE_SCORE (QUAN_PIECE_SCORE = 10)

const OAQ_QUAN_TOP = 0;
const OAQ_QUAN_BOT = 6;
const OAQ_P1_PITS = [1, 2, 3, 4, 5];
const OAQ_P2_PITS = [11, 10, 9, 8, 7];

const QUAN_PIECE_SCORE = 10; // Mỗi con cờ "Quan" đang giữ được tính 10 điểm vào tổng điểm

let activeGameType = 'co-ganh';

const oaqState = {
  pits: [10, 5, 5, 5, 5, 5, 10, 5, 5, 5, 5, 5],
  initialDanCount: 5,
  turn: 1, // 1 = Người chơi 1 (Bạn), 2 = Người chơi 2 (Đối thủ / Máy)
  selectedPit: null,
  waitingForRefillChoice: false,
  refillChoices: [],
  scores: { 1: 0, 2: 0 },     // Số quân trữ hiện có
  debt: { 1: 0, 2: 0 },       // Số quân nợ đối thủ
  quanCount: { 1: 0, 2: 0 },  // Số con cờ "Quan" mỗi bên đang giữ
  moveLogs: [],
  lastActivePits: [],
  gameOver: false,
  deadEndNoticeShown: false,
  winner: null,
  aiTimer: null
};

function isQuanPit(idx) {
  return idx === OAQ_QUAN_TOP || idx === OAQ_QUAN_BOT;
}

function getSidePits(player) {
  return player === 1 ? OAQ_P1_PITS : OAQ_P2_PITS;
}

function getAdjacentToQuanPits(player) {
  const row = getSidePits(player);
  return [row[0], row[row.length - 1]];
}

function isSideRowEmpty(pits, player) {
  return getSidePits(player).every((idx) => pits[idx] === 0);
}

function nextPitIndex(idx, dir) {
  return (idx + dir + 12) % 12;
}

function computeOaqFinalScores(st = oaqState) {
  const p1Score = (st.scores[1] || 0) - (st.debt[1] || 0) + (st.quanCount[1] || 0) * QUAN_PIECE_SCORE;
  const p2Score = (st.scores[2] || 0) - (st.debt[2] || 0) + (st.quanCount[2] || 0) * QUAN_PIECE_SCORE;
  return { 1: p1Score, 2: p2Score };
}

function settleCapturedStones(player, gainedCount, gainedQuan) {
  const opp = player === 1 ? 2 : 1;
  oaqState.quanCount[player] += gainedQuan;

  let remaining = gainedCount;
  let paidDebt = 0;

  if (oaqState.debt[player] > 0 && remaining > 0) {
    paidDebt = Math.min(oaqState.debt[player], remaining);
    oaqState.debt[player] -= paidDebt;
    oaqState.scores[opp] += paidDebt;
    remaining -= paidDebt;
  }

  if (remaining > 0) {
    oaqState.scores[player] += remaining;
  }
  return { paidDebt, addedToReserve: remaining };
}

function clearOaqRefillHighlight() {
  oaqState.waitingForRefillChoice = false;
  oaqState.refillChoices = [];
}

function ensureSideHasPlayablePits(player) {
  if (!isSideRowEmpty(oaqState.pits, player)) {
    clearOaqRefillHighlight();
    return { status: 'ok' };
  }

  const reserve = oaqState.scores[player];
  const opp = player === 1 ? 2 : 1;
  const row = getSidePits(player);

  // 1. Quân trữ >= 5 -> Tự động rải mỗi ô 1 quân
  if (reserve >= 5) {
    row.forEach((idx) => { oaqState.pits[idx] += 1; });
    oaqState.scores[player] -= 5;
    clearOaqRefillHighlight();
    oaqState.lastActivePits = [...row];
    return { status: 'auto-refilled' };
  }

  // 2. 0 < Quân trữ < 5 -> Đánh sáng 2 ô sát ô Quan để chọn ô bắt đầu rải lần lượt
  if (reserve > 0) {
    oaqState.waitingForRefillChoice = true;
    oaqState.refillChoices = [row[0], row[row.length - 1]];
    oaqState.selectedPit = null;
    return { status: 'choose-near-quan', reserve, choices: [...oaqState.refillChoices] };
  }

  // 3. Hết quân trữ -> Giữ nguyên con cờ "Quan", đi vay 5 quân từ đối thủ
  clearOaqRefillHighlight();
  if (oaqState.scores[opp] < 5) {
    return { status: 'opp-insufficient-loan', needed: 5, available: oaqState.scores[opp] };
  }

  oaqState.scores[opp] -= 5;
  oaqState.debt[player] += 5;
  row.forEach((idx) => { oaqState.pits[idx] += 1; });
  oaqState.lastActivePits = [...row];
  return { status: 'borrowed-from-opp', borrowed: 5 };
}

function handleOaqRefillChoiceClick(chosenIndex, player) {
  if (!oaqState.waitingForRefillChoice || !oaqState.refillChoices.includes(chosenIndex)) return false;

  const row = getSidePits(player);
  const reserve = oaqState.scores[player];
  const orderedRow = (chosenIndex === row[0]) ? [...row] : [...row].reverse();

  for (let i = 0; i < reserve; i++) {
    oaqState.pits[orderedRow[i]] += 1;
  }

  oaqState.scores[player] = 0;
  oaqState.lastActivePits = orderedRow.slice(0, reserve);
  clearOaqRefillHighlight();
  SoundFX.playMove();
  setStatusNotice(`Đã rải ${reserve} quân bắt đầu từ ô #${chosenIndex}. Hãy chọn ô để đi!`);
  renderOaqBoard();
  return true;
}

function finishOaqGame(reasonText) {
  if (oaqState.aiTimer) {
    clearTimeout(oaqState.aiTimer);
    oaqState.aiTimer = null;
  }
  oaqState.gameOver = true;
  clearOaqRefillHighlight();

  const finalScores = computeOaqFinalScores(oaqState);
  let winner = 0;
  if (finalScores[1] > finalScores[2]) winner = 1;
  else if (finalScores[2] > finalScores[1]) winner = 2;
  oaqState.winner = winner;

  const modal = document.getElementById('victoryModal');
  const titleEl = document.getElementById('victoryTitle');
  const subEl = document.getElementById('victorySubtitle');
  const badgeEl = document.getElementById('victoryBadge');

  if (winner === 1) {
    titleEl.textContent = 'Người chơi 1 Thắng!';
    badgeEl.textContent = '🏆';
  } else if (winner === 2) {
    titleEl.textContent = 'Người chơi 2 Thắng!';
    badgeEl.textContent = '🤖';
  } else {
    titleEl.textContent = 'Hòa Ván!';
    badgeEl.textContent = '🤝';
  }

  subEl.textContent = `${reasonText} Điểm cuối: Người chơi 1: ${finalScores[1]} (Trữ: ${oaqState.scores[1]}, Nợ: ${oaqState.debt[1]}, Cờ Quan: ${oaqState.quanCount[1]}) — Người chơi 2: ${finalScores[2]} (Trữ: ${oaqState.scores[2]}, Nợ: ${oaqState.debt[2]}, Cờ Quan: ${oaqState.quanCount[2]}).`;
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
  renderOaqBoard();
}

function executeOaqSowAndCapture(player, startPit, dir) {
  if (oaqState.gameOver) return false;
  const count = oaqState.pits[startPit];
  if (count <= 0) return false;

  oaqState.pits[startPit] = 0;
  let cur = startPit;
  const touched = [startPit];
  let stonesInHand = count;

  while (true) {
    for (let s = 0; s < stonesInHand; s++) {
      cur = nextPitIndex(cur, dir);
      oaqState.pits[cur] += 1;
      touched.push(cur);
      SoundFX.playPebbleDrop(s);
    }

    const nextIdx = nextPitIndex(cur, dir);
    const nextNextIdx = nextPitIndex(nextIdx, dir);

    if (!isQuanPit(nextIdx) && oaqState.pits[nextIdx] > 0) {
      cur = nextIdx;
      stonesInHand = oaqState.pits[cur];
      oaqState.pits[cur] = 0;
      continue;
    }

    if (oaqState.pits[nextIdx] === 0 && oaqState.pits[nextNextIdx] > 0) {
      let captureCursor = nextNextIdx;
      let totalCapturedStones = 0;
      let totalCapturedQuan = 0;

      let blockedDeadEnd = false;
      while (oaqState.pits[captureCursor] > 0) {
        const afterGap = nextPitIndex(captureCursor, dir);
        const afterAfterGap = nextPitIndex(afterGap, dir);

        if (isQuanPit(captureCursor)) {
          const extraStonesInQuan = Math.max(0, oaqState.pits[captureCursor] - 1);
          if (extraStonesInQuan < 5) {
            // Số quân trong ô Quan (ngoài chính con quan) < 5 -> không được ăn, tính là cụt đường
            blockedDeadEnd = true;
            break;
          }
          totalCapturedQuan += 1;
          totalCapturedStones += extraStonesInQuan;
        } else {
          totalCapturedStones += oaqState.pits[captureCursor];
        }

        oaqState.pits[captureCursor] = 0;
        touched.push(captureCursor);

        if (oaqState.pits[afterGap] === 0 && oaqState.pits[afterAfterGap] > 0) {
          captureCursor = afterAfterGap;
        } else {
          break;
        }
      }

      if (blockedDeadEnd) {
        oaqState.deadEndNoticeShown = true;
        setStatusNotice('Cụt đường: số quân trong ô Quan (ngoài chính con quan) nhỏ hơn 5 nên không được ăn.');
      }

      if (totalCapturedStones > 0 || totalCapturedQuan > 0) {
        SoundFX.playCapture();
        settleCapturedStones(player, totalCapturedStones, totalCapturedQuan);
      }
    } else {
      SoundFX.playMove();
    }
    break;
  }

  oaqState.lastActivePits = touched;
  oaqState.selectedPit = null;

  const dirLabel = dir === 1 ? 'Phải →' : '← Trái';
  oaqState.moveLogs.push({
    player,
    text: `Người chơi ${player} rải ô #${startPit} (${dirLabel})`
  });

  if (oaqState.pits[OAQ_QUAN_TOP] === 0 && oaqState.pits[OAQ_QUAN_BOT] === 0) {
    finishOaqGame('Hai ô Quan đã hết sạch.');
    return true;
  }

  const nextTurn = player === 1 ? 2 : 1;
  oaqState.turn = nextTurn;

  const refillResult = ensureSideHasPlayablePits(nextTurn);
  if (refillResult.status === 'opp-insufficient-loan') {
    finishOaqGame('Hết quân cho vay — kết thúc ván!');
    return true;
  }

  if (refillResult.status === 'borrowed-from-opp') {
    setStatusNotice(`Người chơi ${nextTurn} giữ con cờ Quan, vay 5 quân từ đối thủ và rải đều 5 ô.`);
  } else if (refillResult.status === 'choose-near-quan') {
    setStatusNotice(`Còn ${refillResult.reserve} quân trữ: chọn 1 trong 2 ô sáng sát ô Quan để rải.`);
  } else if (refillResult.status === 'auto-refilled') {
    setStatusNotice(`Người chơi ${nextTurn} tự động rải 5 quân từ kho trữ.`);
  } else if (!oaqState.deadEndNoticeShown) {
    setStatusNotice(nextTurn === 1 ? 'Lượt của bạn: chọn ô dân và hướng rải.' : 'Lượt đối thủ đang tính...');
  }
  oaqState.deadEndNoticeShown = false;

  renderOaqBoard();
  scheduleOaqAiIfNeeded();
  return true;
}

function handleOaqPitClick(pitIdx) {
  if (oaqState.gameOver) return;
  if (state.gameMode !== 'pvp' && oaqState.turn === 2) return;

  const player = oaqState.turn;

  // Nếu đang chờ chọn 1 trong 2 ô sát ô Quan khi 0 < quân trữ < 5
  if (oaqState.waitingForRefillChoice) {
    if (!oaqState.refillChoices.includes(pitIdx)) {
      SoundFX.playInvalid();
      setStatusNotice(`Còn ${oaqState.scores[player]} quân trữ: hãy chọn 1 trong 2 ô sáng sát ô Quan (#${oaqState.refillChoices[0]} hoặc #${oaqState.refillChoices[1]}).`);
      return;
    }
    handleOaqRefillChoiceClick(pitIdx, player);
    return;
  }

  const sidePits = getSidePits(player);
  if (!sidePits.includes(pitIdx) || oaqState.pits[pitIdx] <= 0) {
    SoundFX.playInvalid();
    return;
  }

  oaqState.selectedPit = oaqState.selectedPit === pitIdx ? null : pitIdx;
  SoundFX.playSelect();
  updateOaqActionBar();
  renderOaqBoard();
}

function updateOaqActionBar() {
  const dirBar = document.getElementById('oaqDirBar');
  const btnLeft = document.getElementById('btnOaqDirUp');
  const btnRight = document.getElementById('btnOaqDirDown');
  const btnLowLeft = document.getElementById('btnOaqLowLeft');
  const btnLowRight = document.getElementById('btnOaqLowRight');
  const btnCancel = document.getElementById('btnOaqCancelSelect');
  if (!dirBar) return;

  const canAct = !oaqState.gameOver && (state.gameMode === 'pvp' || oaqState.turn === 1);
  if (!canAct || oaqState.selectedPit === null || oaqState.waitingForRefillChoice) {
    dirBar.classList.add('hidden');
    return;
  }

  dirBar.classList.remove('hidden');
  btnLeft.classList.remove('hidden');
  btnRight.classList.remove('hidden');
  if (btnLowLeft) btnLowLeft.classList.add('hidden');
  if (btnLowRight) btnLowRight.classList.add('hidden');
  btnCancel.classList.remove('hidden');
}

function scheduleOaqAiIfNeeded() {
  if (oaqState.aiTimer) {
    clearTimeout(oaqState.aiTimer);
    oaqState.aiTimer = null;
  }
  if (oaqState.gameOver || state.gameMode === 'pvp' || oaqState.turn !== 2) return;

  oaqState.aiTimer = setTimeout(() => {
    if (oaqState.gameOver || oaqState.turn !== 2) return;

    if (oaqState.waitingForRefillChoice) {
      const pickStart = oaqState.refillChoices[Math.floor(Math.random() * oaqState.refillChoices.length)];
      handleOaqRefillChoiceClick(pickStart, 2);
      // Sau khi rải xong thì AI tiếp tục đi nước kế
      scheduleOaqAiIfNeeded();
      return;
    }

    const candidates = OAQ_P2_PITS.filter((idx) => oaqState.pits[idx] > 0);
    if (candidates.length === 0) {
      finishOaqGame('Đối thủ hết ô dân hợp lệ.');
      return;
    }
    const pickPit = candidates[Math.floor(Math.random() * candidates.length)];
    const pickDir = Math.random() < 0.5 ? -1 : 1;
    executeOaqSowAndCapture(2, pickPit, pickDir);
  }, 520);
}

function renderOaqPitElement(idx, isQuan) {
  const pit = document.createElement('div');
  pit.className = 'oaq-pit' + (isQuan ? ' oaq-quan' : '');
  pit.dataset.index = String(idx);

  const isRefillChoice = oaqState.waitingForRefillChoice && oaqState.refillChoices.includes(idx);
  const isPlayable = !oaqState.gameOver && (state.gameMode === 'pvp' || oaqState.turn === 1) && (
    isRefillChoice ||
    (!oaqState.waitingForRefillChoice && getSidePits(oaqState.turn).includes(idx) && oaqState.pits[idx] > 0)
  );

  if (isRefillChoice) pit.classList.add('refill-choice');
  else if (isPlayable) pit.classList.add('oaq-playable');
  if (oaqState.selectedPit === idx) pit.classList.add('oaq-selected');
  if (oaqState.lastActivePits.includes(idx)) pit.classList.add('oaq-last-active');

  const count = oaqState.pits[idx];
  const area = document.createElement('div');
  area.className = 'oaq-pebble-area';

  const visualStones = Math.min(count, 14);
  for (let i = 0; i < visualStones; i++) {
    const p = document.createElement('span');
    p.className = 'pebble ' + (isQuan && i === 0 ? 'pebble-quan' : 'pebble-dan tone-warm');
    if (isQuan && i === 0) {
      p.style.width = '18px';
      p.style.height = '14px';
    }
    const angle = (i * 2.39996) % (Math.PI * 2);
    const radius = 8 + (i % 4) * 6;
    p.style.left = `calc(50% + ${Math.cos(angle) * radius}px - 6px)`;
    p.style.top = `calc(50% + ${Math.sin(angle) * radius * 0.72}px - 5px)`;
    area.appendChild(p);
  }

  const badge = document.createElement('span');
  badge.className = 'oaq-count-badge';
  badge.textContent = String(count);

  pit.appendChild(area);
  pit.appendChild(badge);
  pit.addEventListener('click', () => handleOaqPitClick(idx));
  return pit;
}

function renderOaqBoard() {
  const container = document.getElementById('oaqBoardContainer');
  if (!container) return;
  container.innerHTML = '';

  const topQuan = renderOaqPitElement(OAQ_QUAN_TOP, true);
  const middleGrid = document.createElement('div');
  middleGrid.className = 'oaq-middle-grid';

  for (let row = 0; row < 5; row++) {
    const p1Idx = OAQ_P1_PITS[row];
    const p2Idx = OAQ_P2_PITS[row];
    middleGrid.appendChild(renderOaqPitElement(p1Idx, false));
    middleGrid.appendChild(renderOaqPitElement(p2Idx, false));
  }

  const botQuan = renderOaqPitElement(OAQ_QUAN_BOT, true);

  container.appendChild(topQuan);
  container.appendChild(middleGrid);
  container.appendChild(botQuan);

  const dotBlue = document.getElementById('dotScoreBlue');
  const dotRed = document.getElementById('dotScoreRed');
  const labelYou = document.getElementById('labelScoreYou');
  const labelOpp = document.getElementById('labelScoreOpp');
  if (dotBlue) dotBlue.classList.add('hidden');
  if (dotRed) dotRed.classList.add('hidden');
  if (labelYou) labelYou.textContent = 'Quan';
  if (labelOpp) labelOpp.textContent = 'Quân';
  document.getElementById('scoreBlue').textContent = String(oaqState.quanCount[1] || 0);
  document.getElementById('scoreRed').textContent = String(oaqState.scores[1] || 0);

  const turnText = document.getElementById('turnText');
  if (turnText) {
    if (oaqState.waitingForRefillChoice) {
      turnText.textContent = oaqState.turn === 1 ? 'Chọn ô sáng sát Quan để rải' : 'Đối thủ chọn ô sát Quan';
    } else {
      turnText.textContent = oaqState.turn === 1 ? 'Lượt đi của bạn' : 'Lượt đi của đối thủ';
    }
  }
  updateOaqActionBar();
  if (typeof updateHUD === 'function') updateHUD();
}

function startNewOaqGame() {
  if (oaqState.aiTimer) {
    clearTimeout(oaqState.aiTimer);
    oaqState.aiTimer = null;
  }
  const n = Math.max(5, Number(oaqState.initialDanCount) || 5);
  oaqState.pits = [10, n, n, n, n, n, 10, n, n, n, n, n];
  oaqState.turn = 1;
  oaqState.selectedPit = null;
  clearOaqRefillHighlight();
  oaqState.scores = { 1: 0, 2: 0 };
  oaqState.debt = { 1: 0, 2: 0 };
  oaqState.quanCount = { 1: 0, 2: 0 };
  oaqState.moveLogs = [];
  oaqState.lastActivePits = [];
  oaqState.gameOver = false;
  oaqState.winner = null;

  setStatusNotice('Bắt đầu ván Ô Ăn Quan. Chọn ô dân bên bạn và hướng rải.');
  renderOaqBoard();
}

function switchActiveGame(gameType) {
  activeGameType = gameType === 'o-an-quan' ? 'o-an-quan' : 'co-ganh';
  const isOaq = activeGameType === 'o-an-quan';

  document.getElementById('coGanhBoardWrapper').classList.toggle('hidden', isOaq);
  document.getElementById('oaqBoardWrapper').classList.toggle('hidden', !isOaq);
  document.getElementById('oaqBoardWrapper').classList.toggle('flex', isOaq);
  document.getElementById('appHeaderTitle').textContent = isOaq ? 'Ô Ăn Quan' : 'Cờ Gánh';
  document.getElementById('oaqFormationField').classList.toggle('hidden', !isOaq);

  const dotBlue = document.getElementById('dotScoreBlue');
  const dotRed = document.getElementById('dotScoreRed');
  const labelYou = document.getElementById('labelScoreYou');
  const labelOpp = document.getElementById('labelScoreOpp');
  if (isOaq) {
    if (dotBlue) dotBlue.classList.add('hidden');
    if (dotRed) dotRed.classList.add('hidden');
    if (labelYou) labelYou.textContent = 'Quan';
    if (labelOpp) labelOpp.textContent = 'Quân';
    startNewOaqGame();
  } else {
    if (dotBlue) dotBlue.classList.remove('hidden');
    if (dotRed) dotRed.classList.remove('hidden');
    if (labelYou) labelYou.textContent = 'Bạn';
    if (labelOpp) labelOpp.textContent = 'Đối thủ';
    startNewGame(true);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const btnLeft = document.getElementById('btnOaqDirUp');
  const btnRight = document.getElementById('btnOaqDirDown');
  const btnCancel = document.getElementById('btnOaqCancelSelect');
  const btnMinus = document.getElementById('btnOaqStoneMinus');
  const btnPlus = document.getElementById('btnOaqStonePlus');

  if (btnLeft) {
    btnLeft.addEventListener('click', () => {
      if (oaqState.selectedPit === null) return;
      executeOaqSowAndCapture(oaqState.turn, oaqState.selectedPit, -1);
    });
  }
  if (btnRight) {
    btnRight.addEventListener('click', () => {
      if (oaqState.selectedPit === null) return;
      executeOaqSowAndCapture(oaqState.turn, oaqState.selectedPit, 1);
    });
  }
  if (btnCancel) {
    btnCancel.addEventListener('click', () => {
      oaqState.selectedPit = null;
      updateOaqActionBar();
      renderOaqBoard();
    });
  }
  if (btnMinus) {
    btnMinus.addEventListener('click', () => {
      oaqState.initialDanCount = Math.max(5, (oaqState.initialDanCount || 5) - 1);
      document.getElementById('oaqStoneCountValue').textContent = String(oaqState.initialDanCount);
      if (activeGameType === 'o-an-quan') startNewOaqGame();
    });
  }
  if (btnPlus) {
    btnPlus.addEventListener('click', () => {
      oaqState.initialDanCount = Math.min(20, (oaqState.initialDanCount || 5) + 1);
      document.getElementById('oaqStoneCountValue').textContent = String(oaqState.initialDanCount);
      if (activeGameType === 'o-an-quan') startNewOaqGame();
    });
  }
});
