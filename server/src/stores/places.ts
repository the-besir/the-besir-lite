import { Logger } from '@nestjs/common';
import { env } from '../common/env';

export interface PlaceHit {
  placeId: string | null;
  name: string;
  address: string;
  category: string;
}

const clean = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

/** 플레이스 주소에서 숫자 ID (place.naver.com/restaurant/123, map.naver.com/p/entry/place/123, m.place.naver.com/...) */
export function placeIdOf(link: string | null | undefined): string | null {
  if (!link) return null;
  const m = /(?:place|entry\/place|restaurant|cafe|hairshop|accommodation)\/(\d{5,})/.exec(link) ?? /[?&]id=(\d{5,})/.exec(link);
  return m ? m[1] : null;
}

const logger = new Logger('Places');

/**
 * 네이버 지역 검색으로 매장 찾기. 키가 없으면 빈 목록.
 * - NAVER API HUB: NAVER_HUB_CLIENT_ID · NAVER_HUB_CLIENT_SECRET (먼저)
 * - 개발자센터: NAVER_CLIENT_ID · NAVER_CLIENT_SECRET
 * 지역 검색은 플레이스 ID 를 주지 않는 때가 많다: link 에 있으면 꺼내고, 없으면 null (앱에서 플레이스 주소를 붙여 넣게).
 */
export async function searchPlaces(q: string): Promise<PlaceHit[]> {
  const qs = `query=${encodeURIComponent(q)}&display=5`;
  let url: string;
  let headers: Record<string, string>;
  if (env('NAVER_HUB_CLIENT_ID') && env('NAVER_HUB_CLIENT_SECRET')) {
    url = `https://naverapihub.apigw.ntruss.com/search/v1/local?${qs}`;
    headers = {
      'X-NCP-APIGW-API-KEY-ID': env('NAVER_HUB_CLIENT_ID')!,
      'X-NCP-APIGW-API-KEY': env('NAVER_HUB_CLIENT_SECRET')!,
    };
  } else if (env('NAVER_CLIENT_ID') && env('NAVER_CLIENT_SECRET')) {
    url = `https://openapi.naver.com/v1/search/local.json?${qs}`;
    headers = { 'X-Naver-Client-Id': env('NAVER_CLIENT_ID')!, 'X-Naver-Client-Secret': env('NAVER_CLIENT_SECRET')! };
  } else return [];
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) {
      logger.warn(`지역 검색 실패 ${r.status}`);
      return [];
    }
    const j = (await r.json()) as { items?: { title: string; link?: string; category?: string; address?: string; roadAddress?: string }[] };
    return (j.items ?? []).map((i) => ({
      placeId: placeIdOf(i.link),
      name: clean(i.title),
      address: i.roadAddress || i.address || '',
      category: i.category ?? '',
    }));
  } catch (e) {
    logger.warn(`지역 검색 실패: ${(e as Error).message}`);
    return [];
  }
}
