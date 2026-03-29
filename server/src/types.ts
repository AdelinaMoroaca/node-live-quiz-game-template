import type { WebSocket } from 'ws';

// ============== CORE ENTITIES ==============

export interface Player {
  name: string;
  index: number | string;
  score: number;
}

export interface Question {
  text: string;
  options: string[];
  correctIndex: number;
  timeLimitSec: number;
}

export interface Game {
  id: string;
  code: string;
  hostId: number | string;
  questions: Question[];
  players: Player[];
  currentQuestion: number;
  status: 'waiting' | 'in_progress' | 'finished';
  questionStartTime?: number;
  questionTimer?: NodeJS.Timeout;
}

export interface User {
  name: string;
  password: string;
  index: number | string;
}

export interface AnswerData {
  answerIndex: number;
  timeRemaining: number;
}

// ============== MESSAGE TYPES ==============

export interface WSMessage {
  type: string;
  data: string | object;
  id: number;
}

export interface RegData {
  name: string;
  password: string;
}

export interface CreateGameData {
  questions: Question[];
}

export interface JoinGameData {
  code: string;
}

export interface StartGameData {
  gameId: string;
}

export interface AnswerRequestData {
  gameId: string;
  questionIndex: number;
  answerIndex: number;
}

// ============== RESPONSE TYPES ==============

export interface RegResponse {
  name: string;
  index: number | string;
  error: boolean;
  errorText: string;
}

export interface GameCreatedResponse {
  gameId: string;
  code: string;
}

export interface GameJoinedResponse {
  gameId: string;
}

export interface PlayerJoinedResponse {
  playerName: string;
  playerCount: number;
}

export interface QuestionBroadcast {
  questionNumber: number;
  totalQuestions: number;
  text: string;
  options: string[];
  timeLimitSec: number;
}

export interface PlayerResult {
  name: string;
  answered: boolean;
  correct: boolean;
  pointsEarned: number;
  totalScore: number;
}

export interface QuestionResultResponse {
  questionIndex: number;
  correctIndex: number;
  playerResults: PlayerResult[];
}

export interface ScoreboardEntry {
  name: string;
  score: number;
  rank: number;
}

export interface GameFinishedResponse {
  scoreboard: ScoreboardEntry[];
}

export interface AnswerAcceptedResponse {
  questionIndex: number;
}

export interface UpdatePlayersData {
  name: string;
  index: number | string;
  score: number;
}