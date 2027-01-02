import { NextResponse } from 'next/server';

// 예전 revalidate = 60 방식은 한동안 방문자가 없으면 마지막 방송 때 저장된 답을 먼저 보여줬습니다.
// 이제 30초가 지난 답은 쓰지 않고 숲에서 새로 확인합니다. 30초 안의 요청은 저장된 답을 함께 씁니다.
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // 💡 여기에 몽나님의 진짜 숲(SOOP) 영문 아이디를 적어주세요! (예: 'mongna123')
    const soopId = 'pinktape8'; 
    
    // 숲(구 아프리카) 방송국 정보 가져오기
    const res = await fetch(`https://bjapi.afreecatv.com/api/${soopId}/station`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000)
    });

    if (!res.ok) {
      throw new Error(`SOOP station API returned ${res.status}`);
    }
    
    const data = await res.json();

    // broad_no(방송 번호)가 존재하면 생방송 중인 것으로 판단
    const broad = data?.broad;
    if (broad !== null && (typeof broad !== 'object' || Array.isArray(broad))) {
      throw new Error('Invalid SOOP station response');
    }
    const isLive = !!broad?.broad_no;
    const rawThumbnail = typeof broad?.broad_thumb === 'string'
      ? broad.broad_thumb.trim()
      : '';
    // station 응답에는 broad_thumb가 빠질 수 있어, SOOP의 방송 썸네일 경로를 broad_no로 구성
    const thumbnail = !isLive
      ? ''
      : rawThumbnail
        ? rawThumbnail.startsWith('//') ? `https:${rawThumbnail}` : rawThumbnail
        : `https://liveimg.sooplive.com/m/${encodeURIComponent(String(broad.broad_no))}`;

    return NextResponse.json({ isLive, thumbnail }, {
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=30' }
    });
  } catch (error) {
    return NextResponse.json({ isLive: false, thumbnail: '' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
