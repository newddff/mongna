export type LiveState = { live: boolean | null; thumbnail: string; checkedAt: number };
export const LIVE_STALE_MS = 3 * 60 * 1000;
export const INITIAL_LIVE_STATE: LiveState = { live: false, thumbnail: '', checkedAt: 0 };

// 자동 감지 결과만 다룹니다. 관리자 수동 설정(homeData.isLive)은 여기에 섞지 않습니다.
// 조회에 실패하면 마지막 성공 후 3분까지만 이전 값을 유지하고, 그 뒤에는 null(확인 불가)로 바꿉니다.
export function nextLiveState(previous: LiveState, data: any, now: number): LiveState {
  if (data && typeof data.isLive === 'boolean') {
    return { live: data.isLive, thumbnail: typeof data.thumbnail === 'string' ? data.thumbnail : '', checkedAt: now };
  }
  return now - previous.checkedAt >= LIVE_STALE_MS ? { ...previous, live: null, thumbnail: '' } : previous;
}
