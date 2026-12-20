/*
 * 더비서 라이트 앱(iOS · Android WebView 셸)이 app.<도메인> 페이지에 넣는 스크립트. 두 앱이 같은 파일을 쓴다.
 * (iOS: 앱 번들 리소스, Android: assets. 페이지가 열리기 전에 들어간다)
 *
 * ── 웹에서 쓰는 API ──────────────────────────────────────────────────────────
 *  window.liteApp.isApp      true (앱 안일 때만 window.liteApp 이 있다. 웹 브라우저에서는 undefined)
 *  window.liteApp.platform   'ios' | 'android'
 *  window.liteApp.version    앱 버전 '1.0.0'
 *  window.liteApp.pushToken  마지막으로 받은 푸시 토큰 detail({ token, platform, sandbox }) 또는 null
 *
 *  liteApp.share({ title, text, url })      휴대폰 공유 시트. Promise<void>
 *  liteApp.openExternal(url)                 앱 밖(사파리 · 크롬 · 전화 · 카카오톡 등)으로 연다
 *  liteApp.setTheme({ statusBar, background })
 *      statusBar: 'dark'  = 상태바 글자 · 아이콘이 검정 (밝은 화면용, 기본)
 *                 'light' = 상태바 글자 · 아이콘이 흰색 (어두운 화면용)
 *      background: '#RRGGBB' 앱 바탕색(상태바 · 홈 바 뒤, 화면이 뜨기 전 잠깐 보이는 색). 생략하면 그대로
 *      한 번이라도 부르면 그 뒤로는 자동 맞춤(아래)을 하지 않는다
 *  liteApp.requestPush()                     알림 권한을 묻고 기기 토큰을 받는다.
 *      Promise<{ token, platform, sandbox } | null>  (거절 · 푸시 없는 빌드 · 15초 안에 못 받으면 null)
 *      토큰은 'lite-push-token' 이벤트로도 온다 → 웹이 서버에 등록한다
 *  liteApp.openSettings()                    휴대폰 설정의 이 앱 알림 화면 (알림을 거절한 뒤 켜게 할 때)
 *
 * ── 앱이 보내는 이벤트 (window.addEventListener) ─────────────────────────────
 *  'lite-push-token'  detail { token, platform: 'ios' | 'android', sandbox }   (sandbox: iOS 개발 빌드면 true → APNs 시험 서버)
 *  'lite-push-open'   detail { url }  푸시 알림을 눌렀다(앱이 이미 떠 있을 때). url 은 앱 안 전체 주소.
 *                     웹이 event.preventDefault() 하면 웹이 직접 이동(라우터)하고, 안 하면 bridge 가 location.href 로 연다.
 *                     앱이 꺼져 있다가 알림으로 켜진 때는 그 주소로 바로 열려 이벤트가 없다
 *  'lite-resume'      detail {}  앱이 다시 화면에 나왔다(백그라운드 → 앞). 새 리뷰 다시 불러오기 등에 쓴다
 *
 * ── 안전 영역 ────────────────────────────────────────────────────────────────
 *  웹뷰는 화면 전체(상태바 · 홈 바 밑까지)를 그린다. 웹은 아래 CSS 변수로 비운다:
 *    padding-top: var(--lite-safe-top, env(safe-area-inset-top, 0px));   (bottom · left · right 도 같음)
 *  iOS 는 env(safe-area-inset-*) 값, Android 는 앱이 잰 값(키보드가 열리면 bottom 0)을 넣는다.
 *  <html> 에 lite-app · lite-ios | lite-android 클래스가 붙는다.
 *
 * ── 그 밖에 bridge 가 알아서 하는 것 ─────────────────────────────────────────
 *  - <a download href="blob: | data:"> · a.click() 파일 받기 → 앱이 파일로 저장하고 공유 시트를 연다
 *  - window.print() → 앱 인쇄 화면
 *  - navigator.share 가 없는 웹뷰(Android)에 liteApp.share 로 채운다
 *  - 확대 · 끝에서 튕김 · 탭할 때 회색 번쩍임을 막고 viewport-fit=cover 를 넣는다
 *  - 테마 자동 맞춤: setTheme 을 부르기 전까지 <html data-theme="dark"> 또는 class="dark" 면 상태바를 흰 글자로
 *
 * ── 앱과 주고받는 메시지 (웹이 직접 쓸 일은 없다) ────────────────────────────
 *  웹 → 앱: iOS window.webkit.messageHandlers.lite.postMessage(m), Android window.LiteAndroid.postMessage(JSON)
 *    { type: 'ready' } | { type: 'share', title, text, url } | { type: 'open', url } | { type: 'theme', statusBar, background }
 *    | { type: 'push' } | { type: 'settings' } | { type: 'download', name, mime, data(base64) } | { type: 'print' }
 *  앱 → 웹: window.__litePushToken(detail) · __litePushDenied(reason) · __liteOpen({ url }) · __liteResume()
 *           · __liteInsets({ top, right, bottom, left })  (Android, CSS px)
 */
(function () {
  if (window.__liteBridge) return;
  window.__liteBridge = true;

  var ua = navigator.userAgent || '';
  var m = /TheBesirLite\/([0-9A-Za-z.\-]+) (iOS|Android)/.exec(ua);
  var platform = m ? m[2].toLowerCase() : /Android/i.test(ua) ? 'android' : 'ios';
  var version = m ? m[1] : '0';

  function post(msg) {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.lite) {
        window.webkit.messageHandlers.lite.postMessage(msg);
      } else if (window.LiteAndroid) {
        window.LiteAndroid.postMessage(JSON.stringify(msg));
      }
    } catch (e) {}
  }

  function emit(name, detail, cancelable) {
    var ev;
    try {
      ev = new CustomEvent(name, { detail: detail || {}, cancelable: !!cancelable });
    } catch (e) {
      return true;
    }
    return window.dispatchEvent(ev);
  }

  // ── 푸시 ──
  var pushWaiters = [];
  function settlePush(v) {
    var w = pushWaiters;
    pushWaiters = [];
    for (var i = 0; i < w.length; i++) w[i](v);
  }

  var themeManual = false;

  var api = {
    isApp: true,
    platform: platform,
    version: version,
    pushToken: null,
    share: function (o) {
      o = o || {};
      post({ type: 'share', title: String(o.title || ''), text: String(o.text || ''), url: String(o.url || '') });
      return Promise.resolve();
    },
    openExternal: function (url) {
      if (!url) return;
      var u;
      try {
        u = new URL(String(url), location.href).href;
      } catch (e) {
        return;
      }
      post({ type: 'open', url: u });
    },
    setTheme: function (o) {
      o = o || {};
      themeManual = true;
      post({ type: 'theme', statusBar: o.statusBar === 'light' ? 'light' : 'dark', background: o.background ? String(o.background) : '' });
    },
    requestPush: function () {
      return new Promise(function (resolve) {
        var done = false;
        function finish(v) {
          if (done) return;
          done = true;
          resolve(v);
        }
        pushWaiters.push(finish);
        setTimeout(function () {
          finish(null);
        }, 15000);
        post({ type: 'push' });
      });
    },
    openSettings: function () {
      post({ type: 'settings' });
    },
  };
  window.liteApp = api;

  window.__litePushToken = function (t) {
    api.pushToken = t;
    emit('lite-push-token', t);
    settlePush(t);
  };
  window.__litePushDenied = function () {
    settlePush(null);
  };
  window.__liteOpen = function (o) {
    var url = o && o.url;
    if (!url) return;
    if (emit('lite-push-open', { url: url }, true)) location.href = url;
  };
  window.__liteResume = function () {
    emit('lite-resume', {});
  };

  // ── 안전 영역 ──
  function setInsets(o) {
    var s = document.documentElement.style;
    ['top', 'right', 'bottom', 'left'].forEach(function (k) {
      s.setProperty('--lite-safe-' + k, Math.max(0, Math.round(Number(o && o[k]) || 0)) + 'px');
    });
  }
  window.__liteInsets = function (o) {
    window.__liteInsetsLast = o;
    setInsets(o);
  };

  // navigator.share 가 없는 웹뷰(Android)
  if (!navigator.share) {
    try {
      navigator.share = function (o) {
        return api.share(o);
      };
    } catch (e) {}
  }

  // ── 파일 받기 ──
  // createObjectURL 로 만든 Blob 을 기억해 둔다. 페이지가 click() 직후 revoke 해도 읽을 수 있게 한다.
  var blobs = {};
  var create = URL.createObjectURL;
  var revoke = URL.revokeObjectURL;
  URL.createObjectURL = function (o) {
    var u = create.call(URL, o);
    if (o instanceof Blob) blobs[u] = o;
    return u;
  };
  URL.revokeObjectURL = function (u) {
    setTimeout(function () {
      delete blobs[u];
      revoke.call(URL, u);
    }, 60000);
  };

  function save(name, blob) {
    var r = new FileReader();
    r.onload = function () {
      var s = String(r.result);
      post({ type: 'download', name: name, mime: blob.type || 'application/octet-stream', data: s.slice(s.indexOf(',') + 1) });
    };
    r.readAsDataURL(blob);
  }

  function download(a) {
    if (!a || !a.hasAttribute('download')) return false;
    var href = a.href || '';
    var name = a.getAttribute('download') || 'download';
    if (blobs[href]) {
      save(name, blobs[href]);
      return true;
    }
    if (href.indexOf('data:') === 0 || href.indexOf('blob:') === 0) {
      fetch(href)
        .then(function (r) {
          return r.blob();
        })
        .then(function (b) {
          save(name, b);
        });
      return true;
    }
    return false;
  }

  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!download(this)) click.call(this);
  };
  document.addEventListener(
    'click',
    function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
      if (a && download(a)) e.preventDefault();
    },
    true,
  );

  // ── 인쇄 ──
  function print() {
    post({ type: 'print' });
  }
  window.print = print;
  var open = window.open;
  window.open = function (url) {
    var w = open.apply(window, arguments);
    if (w && (!url || url === 'about:blank')) {
      try {
        w.print = print;
      } catch (e) {}
    }
    return w;
  };

  // ── 테마 자동 맞춤 (setTheme 을 부르기 전까지) ──
  var autoTheme = '';
  function sendAutoTheme() {
    if (themeManual) return;
    var h = document.documentElement;
    var dark = h.getAttribute('data-theme') === 'dark' || h.classList.contains('dark');
    var t = dark ? 'light' : 'dark';
    if (t !== autoTheme) post({ type: 'theme', statusBar: (autoTheme = t), background: '' });
  }
  new MutationObserver(sendAutoTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

  // ── 앱처럼 보이게 ──
  var VIEWPORT = 'width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover';
  var APP_CSS =
    'html,body{overscroll-behavior-x:none;overflow-x:clip;max-width:100%}' +
    'html{-webkit-text-size-adjust:100%;touch-action:manipulation}' +
    '*{-webkit-tap-highlight-color:transparent}' +
    'a,img{-webkit-touch-callout:none;-webkit-user-drag:none}' +
    // iOS 는 env() 값을 그대로, Android 는 앱이 __liteInsets 로 넣은 값(인라인 style)이 이긴다
    (platform === 'ios'
      ? ':root{--lite-safe-top:env(safe-area-inset-top,0px);--lite-safe-right:env(safe-area-inset-right,0px);' +
        '--lite-safe-bottom:env(safe-area-inset-bottom,0px);--lite-safe-left:env(safe-area-inset-left,0px)}'
      : '');
  function appify() {
    var d = document;
    var h = d.documentElement;
    if (!h.classList.contains('lite-app')) h.classList.add('lite-app', 'lite-' + platform);
    if (!d.head) return;
    if (!d.getElementById('lite-app-css')) {
      var s = d.createElement('style');
      s.id = 'lite-app-css';
      s.textContent = APP_CSS;
      d.head.appendChild(s);
    }
    var v = d.querySelector('meta[name="viewport"]');
    if (!v) {
      v = d.createElement('meta');
      v.name = 'viewport';
      d.head.appendChild(v);
    }
    if (v.content !== VIEWPORT) v.content = VIEWPORT;
  }
  appify();
  if (window.__liteInsetsLast) setInsets(window.__liteInsetsLast);
  // Android: 안전 영역 값을 바로 달라고 한다 (DOM 이 다 읽히면 한 번 더)
  post({ type: 'ready' });
  function onReady() {
    appify();
    sendAutoTheme();
    // 화면 이동 때 Next.js 가 <head> 를 다시 쓰면 다시 맞춘다
    if (document.head) new MutationObserver(appify).observe(document.head, { childList: true });
    post({ type: 'ready' });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady);
  else onReady();
})();
