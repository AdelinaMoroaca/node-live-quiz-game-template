import { WebSocketServer, WebSocket } from 'ws';
import {
  Player,
  Question,
  Game,
  User,
  AnswerData,
  WSMessage,
  RegData,
  CreateGameData,
  JoinGameData,
  StartGameData,
  AnswerRequestData,
  PlayerResult,
  ScoreboardEntry,
  UpdatePlayersData
} from './types.js';

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

// ============== IN-MEMORY STORAGE ==============
const connections = new Map<WebSocket, number | string>();
const playerConnections = new Map<number | string, WebSocket>();
const users = new Map<string, User>();
const games = new Map<string, Game>();
const gameAnswers = new Map<string, Map<number, Map<number | string, AnswerData>>>();

// ============== HELPER FUNCTIONS ==============

function generateId(): string {
  return Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
}

function generateGameCode(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function sendToClient(ws: WebSocket, type: string, data: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    const message = {
      type,
      data: JSON.stringify(data),
      id: 0
    };
    ws.send(JSON.stringify(message));
  }
}

function broadcastToGame(game: Game, type: string, data: unknown): void {
  const hostWs = playerConnections.get(game.hostId);
  if (hostWs && hostWs.readyState === WebSocket.OPEN) {
    sendToClient(hostWs, type, data);
  }

  for (const player of game.players) {
    const ws = playerConnections.get(player.index);
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendToClient(ws, type, data);
    }
  }
}

function getPlayerName(playerId: number | string): string {
  for (const user of users.values()) {
    if (user.index === playerId) {
      return user.name;
    }
  }
  return '';
}

function findGameByCode(code: string): Game | undefined {
  const upperCode = code.toUpperCase();
  for (const game of games.values()) {
    if (game.code === upperCode) {
      return game;
    }
  }
  return undefined;
}

function findGameByPlayer(playerId: number | string): Game | undefined {
  for (const game of games.values()) {
    if (game.hostId === playerId) return game;
    if (game.players.some(p => p.index === playerId)) return game;
  }
  return undefined;
}

function validateQuestions(questions: Question[]): boolean {
  if (!Array.isArray(questions) || questions.length === 0) {
    return false;
  }

  for (const q of questions) {
    if (!q.text || typeof q.text !== 'string') return false;
    if (!Array.isArray(q.options) || q.options.length !== 4) return false;
    if (typeof q.correctIndex !== 'number' || q.correctIndex < 0 || q.correctIndex > 3) return false;
    if (typeof q.timeLimitSec !== 'number' || q.timeLimitSec <= 0) return false;

    for (const opt of q.options) {
      if (typeof opt !== 'string') return false;
    }
  }

  return true;
}

function getUpdatePlayersData(game: Game): UpdatePlayersData[] {
  return game.players.map(p => ({
    name: p.name,
    index: p.index,
    score: p.score
  }));
}

// ============== HANDLERS ==============

function handleRegistration(ws: WebSocket, data: RegData): void {
  const { name, password } = data;

  if (!name || typeof name !== 'string' || name.trim() === '') {
    sendToClient(ws, 'reg', {
      name: name || '',
      index: '',
      error: true,
      errorText: 'Name is required'
    });
    return;
  }

  if (!password || typeof password !== 'string' || password.trim() === '') {
    sendToClient(ws, 'reg', {
      name,
      index: '',
      error: true,
      errorText: 'Password is required'
    });
    return;
  }

  const trimmedName = name.trim();
  const existingUser = users.get(trimmedName);

  if (existingUser) {
    if (existingUser.password !== password) {
      sendToClient(ws, 'reg', {
        name: trimmedName,
        index: '',
        error: true,
        errorText: 'Invalid password'
      });
      return;
    }

    const oldWs = playerConnections.get(existingUser.index);
    if (oldWs && oldWs !== ws && oldWs.readyState === WebSocket.OPEN) {
      connections.delete(oldWs);
      oldWs.close();
    }

    connections.set(ws, existingUser.index);
    playerConnections.set(existingUser.index, ws);

    sendToClient(ws, 'reg', {
      name: trimmedName,
      index: existingUser.index,
      error: false,
      errorText: ''
    });

    console.log(`User logged in: ${trimmedName}`);
  } else {
    const index = generateId();
    const newUser: User = { name: trimmedName, password, index };
    users.set(trimmedName, newUser);

    connections.set(ws, index);
    playerConnections.set(index, ws);

    sendToClient(ws, 'reg', {
      name: trimmedName,
      index,
      error: false,
      errorText: ''
    });

    console.log(`User registered: ${trimmedName} (${index})`);
  }
}

function handleCreateGame(ws: WebSocket, data: CreateGameData): void {
  const playerId = connections.get(ws);
  if (!playerId) {
    console.log('Create game failed: user not registered');
    return;
  }

  if (!validateQuestions(data.questions)) {
    console.log('Create game failed: invalid questions');
    return;
  }

  const gameId = generateId();
  const code = generateGameCode();

  const game: Game = {
    id: gameId,
    code,
    hostId: playerId,
    questions: data.questions,
    players: [],
    currentQuestion: -1,
    status: 'waiting'
  };

  games.set(gameId, game);
  gameAnswers.set(gameId, new Map());

  sendToClient(ws, 'game_created', { gameId, code });

  console.log(`Game created: ${gameId} with code ${code} by ${getPlayerName(playerId)}`);
}

function handleJoinGame(ws: WebSocket, data: JoinGameData): void {
  const playerId = connections.get(ws);
  if (!playerId) {
    console.log('Join game failed: user not registered');
    return;
  }

  if (!data.code || typeof data.code !== 'string') {
    console.log('Join game failed: invalid code');
    return;
  }

  const game = findGameByCode(data.code);

  if (!game) {
    console.log(`Join game failed: game not found with code ${data.code}`);
    return;
  }

  if (game.status !== 'waiting') {
    console.log('Join game failed: game already started or finished');
    return;
  }

  if (game.hostId === playerId) {
    console.log('Join game failed: host cannot join as player');
    return;
  }

  if (game.players.some(p => p.index === playerId)) {
    console.log('Join game failed: player already in game');
    sendToClient(ws, 'game_joined', { gameId: game.id });
    return;
  }

  const playerName = getPlayerName(playerId);

  const player: Player = {
    name: playerName,
    index: playerId,
    score: 0
  };

  game.players.push(player);

  sendToClient(ws, 'game_joined', { gameId: game.id });

  broadcastToGame(game, 'player_joined', {
    playerName,
    playerCount: game.players.length
  });

  broadcastToGame(game, 'update_players', getUpdatePlayersData(game));

  console.log(`Player ${playerName} joined game ${game.code}. Total players: ${game.players.length}`);
}

function handleStartGame(ws: WebSocket, data: StartGameData): void {
  const playerId = connections.get(ws);
  if (!playerId) {
    console.log('Start game failed: user not registered');
    return;
  }

  if (!data.gameId) {
    console.log('Start game failed: no gameId provided');
    return;
  }

  const game = games.get(data.gameId);

  if (!game) {
    console.log('Start game failed: game not found');
    return;
  }

  if (game.hostId !== playerId) {
    console.log('Start game failed: only host can start the game');
    return;
  }

  if (game.status !== 'waiting') {
    console.log('Start game failed: game not in waiting status');
    return;
  }

  if (game.players.length === 0) {
    console.log('Start game failed: no players in game');
    return;
  }

  game.status = 'in_progress';
  game.currentQuestion = 0;

  console.log(`Game ${game.code} started with ${game.players.length} players!`);

  sendNextQuestion(game);
}

function sendNextQuestion(game: Game): void {
  const question = game.questions[game.currentQuestion];

  const gameAnswerMap = gameAnswers.get(game.id);
  if (gameAnswerMap) {
    gameAnswerMap.set(game.currentQuestion, new Map());
  }

  game.questionStartTime = Date.now();

  const questionData = {
    questionNumber: game.currentQuestion + 1,
    totalQuestions: game.questions.length,
    text: question.text,
    options: question.options,
    timeLimitSec: question.timeLimitSec
  };

  broadcastToGame(game, 'question', questionData);

  console.log(`Question ${game.currentQuestion + 1}/${game.questions.length} sent: "${question.text}"`);

  const questionIndex = game.currentQuestion;
  const timeLimitMs = question.timeLimitSec * 1000;

  game.questionTimer = setTimeout(() => {
    processQuestionEnd(game, questionIndex);
  }, timeLimitMs);
}

function processQuestionEnd(game: Game, questionIndex: number): void {
  game.questionTimer = undefined;

  if (game.currentQuestion !== questionIndex || game.status !== 'in_progress') {
    console.log(`Skipping question end processing for question ${questionIndex} - game state changed`);
    return;
  }

  const question = game.questions[questionIndex];
  const answers = gameAnswers.get(game.id)?.get(questionIndex) || new Map();

  console.log(`Processing results for question ${questionIndex + 1}. Answers received: ${answers.size}/${game.players.length}`);

  const playerResults: PlayerResult[] = game.players.map(player => {
    const answer = answers.get(player.index);
    let pointsEarned = 0;
    let correct = false;
    let answered = false;

    if (answer) {
      answered = true;
      if (answer.answerIndex === question.correctIndex) {
        correct = true;
        const ratio = Math.max(0, Math.min(1, answer.timeRemaining / question.timeLimitSec));
        pointsEarned = Math.round(1000 * ratio);
        player.score += pointsEarned;
      }
    }

    return {
      name: player.name,
      answered,
      correct,
      pointsEarned,
      totalScore: player.score
    };
  });

  const resultData = {
    questionIndex,
    correctIndex: question.correctIndex,
    playerResults
  };

  broadcastToGame(game, 'question_result', resultData);

  console.log(`Question ${questionIndex + 1} results sent. Correct answer: ${question.correctIndex}`);

  setTimeout(() => {
    if (game.status !== 'in_progress') {
      return;
    }

    if (game.currentQuestion < game.questions.length - 1) {
      game.currentQuestion++;
      sendNextQuestion(game);
    } else {
      finishGame(game);
    }
  }, 100);
}

function handleAnswer(ws: WebSocket, data: AnswerRequestData): void {
  const playerId = connections.get(ws);
  if (!playerId) {
    console.log('Answer failed: user not registered');
    return;
  }

  if (!data.gameId) {
    console.log('Answer failed: no gameId');
    return;
  }

  const game = games.get(data.gameId);
  if (!game) {
    console.log('Answer failed: game not found');
    return;
  }

  if (game.status !== 'in_progress') {
    console.log('Answer failed: game not in progress');
    return;
  }

  const isPlayer = game.players.some(p => p.index === playerId);
  if (!isPlayer) {
    console.log('Answer failed: player not in game');
    return;
  }

  if (typeof data.questionIndex !== 'number' || data.questionIndex !== game.currentQuestion) {
    console.log(`Answer failed: wrong question index. Expected ${game.currentQuestion}, got ${data.questionIndex}`);
    return;
  }

  if (typeof data.answerIndex !== 'number' || data.answerIndex < 0 || data.answerIndex > 3) {
    console.log('Answer failed: invalid answer index');
    return;
  }

  const gameAnswerMap = gameAnswers.get(game.id);
  if (!gameAnswerMap) {
    console.log('Answer failed: no answer map for game');
    return;
  }

  const questionAnswers = gameAnswerMap.get(game.currentQuestion);
  if (!questionAnswers) {
    console.log('Answer failed: no answer map for question');
    return;
  }

  if (questionAnswers.has(playerId)) {
    console.log('Answer failed: player already answered');
    return;
  }

  const question = game.questions[game.currentQuestion];
  const now = Date.now();
  const startTime = game.questionStartTime || now;
  const elapsedMs = now - startTime;
  const elapsedSec = elapsedMs / 1000;
  const timeRemaining = Math.max(0, question.timeLimitSec - elapsedSec);

  questionAnswers.set(playerId, {
    answerIndex: data.answerIndex,
    timeRemaining
  });

  sendToClient(ws, 'answer_accepted', { questionIndex: data.questionIndex });

  const playerName = getPlayerName(playerId);
  console.log(`Player ${playerName} answered question ${data.questionIndex + 1} with option ${data.answerIndex}. Time remaining: ${timeRemaining.toFixed(2)}s`);

  if (questionAnswers.size === game.players.length) {
    console.log('All players answered, processing question end early');
    if (game.questionTimer) {
      clearTimeout(game.questionTimer);
      game.questionTimer = undefined;
    }
    processQuestionEnd(game, game.currentQuestion);
  }
}

function finishGame(game: Game): void {
  game.status = 'finished';

  if (game.questionTimer) {
    clearTimeout(game.questionTimer);
    game.questionTimer = undefined;
  }

  const sortedPlayers = [...game.players].sort((a, b) => b.score - a.score);

  const scoreboard: ScoreboardEntry[] = [];
  let currentRank = 1;
  let previousScore = -1;

  for (let i = 0; i < sortedPlayers.length; i++) {
    const player = sortedPlayers[i];

    if (player.score !== previousScore) {
      currentRank = i + 1;
    }

    scoreboard.push({
      name: player.name,
      score: player.score,
      rank: currentRank
    });

    previousScore = player.score;
  }

  broadcastToGame(game, 'game_finished', { scoreboard });

  console.log(`Game ${game.code} finished!`);
  console.log('Final scoreboard:', JSON.stringify(scoreboard, null, 2));

  gameAnswers.delete(game.id);
}

function handleDisconnect(ws: WebSocket): void {
  const playerId = connections.get(ws);

  if (!playerId) {
    console.log('Unknown client disconnected');
    return;
  }

  const playerName = getPlayerName(playerId);
  console.log(`Player disconnected: ${playerName || playerId}`);

  const game = findGameByPlayer(playerId);

  if (game) {
    if (game.hostId === playerId) {
      console.log(`Host disconnected from game ${game.code}`);

      if (game.status === 'waiting') {
        broadcastToGame(game, 'update_players', []);

        if (game.questionTimer) {
          clearTimeout(game.questionTimer);
        }
        games.delete(game.id);
        gameAnswers.delete(game.id);
        console.log(`Game ${game.code} cancelled (host disconnected)`);
      }
    } else {
      const playerIndex = game.players.findIndex(p => p.index === playerId);
      if (playerIndex !== -1) {
        game.players.splice(playerIndex, 1);
        console.log(`Player ${playerName} removed from game ${game.code}. Remaining: ${game.players.length}`);

        broadcastToGame(game, 'update_players', getUpdatePlayersData(game));
      }
    }
  }

  connections.delete(ws);
  playerConnections.delete(playerId);
}

// ============== MESSAGE ROUTER ==============

function handleMessage(ws: WebSocket, rawMessage: string): void {
  try {
    const msg: WSMessage = JSON.parse(rawMessage);

    let data = msg.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        // data might not be JSON, keep as string
      }
    }

    console.log(`\n>>> Received: ${msg.type}`, JSON.stringify(data));

    switch (msg.type) {
      case 'reg':
        handleRegistration(ws, data as RegData);
        break;
      case 'create_game':
        handleCreateGame(ws, data as CreateGameData);
        break;
      case 'join_game':
        handleJoinGame(ws, data as JoinGameData);
        break;
      case 'start_game':
        handleStartGame(ws, data as StartGameData);
        break;
      case 'answer':
        handleAnswer(ws, data as AnswerRequestData);
        break;
      default:
        console.log(`Unknown message type: ${msg.type}`);
    }
  } catch (error) {
    console.error('Error handling message:', error);
    console.error('Raw message:', rawMessage);
  }
}

// ============== WEBSOCKET SERVER ==============

const wss = new WebSocketServer({ port: PORT });

wss.on('connection', (ws: WebSocket) => {
  console.log('\n=== New client connected ===');

  ws.on('message', (message: Buffer) => {
    handleMessage(ws, message.toString());
  });

  ws.on('close', () => {
    handleDisconnect(ws);
  });

  ws.on('error', (error: Error) => {
    console.error('WebSocket error:', error.message);
    handleDisconnect(ws);
  });
});

wss.on('listening', () => {
  console.log(`\n========================================`);
  console.log(`  WebSocket Quiz Server`);
  console.log(`  Running on: ws://localhost:${PORT}`);
  console.log(`========================================\n`);
});

wss.on('error', (error: Error) => {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Please use a different port or kill the existing process.`);
    process.exit(1);
  }
  console.error('Server error:', error);
});

process.on('SIGINT', () => {
  console.log('\nShutting down server...');

  for (const game of games.values()) {
    if (game.questionTimer) {
      clearTimeout(game.questionTimer);
    }
  }

  wss.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  console.log('\nShutting down server...');
  wss.close(() => {
    process.exit(0);
  });
});