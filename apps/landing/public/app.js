(function () {
  'use strict';

  const en = document.documentElement.lang === 'en';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  var SVGNS = 'http://www.w3.org/2000/svg';

  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var reduced = mq.matches;
  if (mq.addEventListener) mq.addEventListener('change', function (e) { reduced = e.matches; });
  function wait(ms) { return new Promise(function (r) { setTimeout(r, reduced ? 0 : ms); }); }

  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS(SVGNS, tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }

  /* ---------------- FSRS（默认参数，演示用） ---------------- */
  var W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
  var DECAY = -0.5, FACTOR = 19 / 81;
  var fsrs = {
    R: function (t, S) { return Math.pow(1 + FACTOR * t / S, DECAY); },
    initS: function (g) { return W[g - 1]; },
    initD: function (g) { return clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10); },
    nextD: function (D, g) {
      var d2 = D + (-W[6] * (g - 3)) * (10 - D) / 9;
      return clamp(W[7] * fsrs.initD(4) + (1 - W[7]) * d2, 1, 10);
    },
    nextS: function (D, S, R, g) {
      if (g === 1) {
        return Math.min(S, W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - R)));
      }
      var hp = g === 2 ? W[15] : 1, eb = g === 4 ? W[16] : 1;
      return S * (1 + Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) * (Math.exp(W[10] * (1 - R)) - 1) * hp * eb);
    },
    // 记忆率降到 r 所需天数
    tAt: function (S, r) { return S / FACTOR * (Math.pow(r, 1 / DECAY) - 1); }
  };

  const zoomDesktop = $('.zoom-desktop');
  zoomDesktop.onclick = () => {
    zoomDesktop.ariaPressed = zoomDesktop.ariaPressed === 'true' ? 'false' : 'true';
  };

  // Static tour of the real reviewer. No account, storage or scheduling writes.
  (function practice() {
    // Screen-reader text for the cards captured by preview/capture.cjs.
    const cards = en ? [
      ['ephemeral', 'Adjective: lasting for a very short time.'],
      ['Complete the line from Shakespeare’s Sonnet 18: Shall I compare thee to a summer’s day?', 'Thou art more lovely and more temperate.'],
      ['What is the height of a complete binary tree with 1,000 nodes? A. 9, B. 10, C. 11, D. 12', 'B. 10'],
    ] : [
      ['abandon', '动词：放弃；抛弃，遗弃。例句出自 2001 年考研英语阅读。'],
      ['荀子《劝学》中从反面论述积累重要性的两句是？', '故不积跬步，无以至千里；不积小流，无以成江海。'],
      ['具有 1000 个结点的完全二叉树，其高度是？A. 9，B. 10，C. 11，D. 12', 'B. 10'],
    ];
    const dialog = $('#study-dialog'), practice = $('#practice'), home = $('.home-indicator');
    const sample = $('.sample-card'), show = $('.show', sample), marks = $('.marks');
    const shots = $$('img', sample).map(img => ({img, base:img.src.replace('0-question.webp','')}));
    const start = $('.launch');
    // The round loops: after the last card the first one comes back, so the queue is never empty.
    const fresh = () => cards.map((_,i)=>i);
    let queue = fresh();
    function draw(answer = false) {
      const n = queue[0];
      for (const {img,base} of shots) {
        img.src = base + n + (answer ? '-answer.webp' : '-question.webp');
        if (!answer && getComputedStyle(img).display !== 'none') {
          const next = new Image();
          next.src = base + n + '-answer.webp';
        }
      }
      $('#sample-content').textContent = cards[n].slice(0,answer ? 2 : 1).join(' ');
      show.hidden = answer;
      marks.hidden = !answer;
    }
    function reveal() {
      if (show.hidden) return;
      draw(true);
      marks.children[2].focus({preventScroll:true});
      if (!dialog.open && matchMedia('(max-width: 640px)').matches && marks.getBoundingClientRect().bottom > innerHeight) {
        $('.handset').scrollIntoView({block:'end'});
      }
    }
    function rate(grade) {
      if (marks.hidden) return;
      const n = queue.shift();
      if (grade === 1) queue.push(n);
      if (!queue.length) queue = fresh();
      draw();
      show.focus({preventScroll:true});
    }
    show.onclick = reveal;
    for (const button of marks.children) button.onclick = () => rate(+button.dataset.grade);
    $('.expand').onclick = start.onclick = () => {
      dialog.append(practice);
      dialog.showModal();
      (show.hidden ? marks.children[2] : show).focus({preventScroll:true});
    };
    dialog.onclose = () => home.before(practice);
    $('.close').onclick = () => dialog.close();
    dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
    document.addEventListener('keydown',e=>{
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      if (!practice.contains(e.target) && e.target !== start) return;
      if (/^[1-4]$/.test(e.key) && !marks.hidden) rate(+e.key);
    });
    draw();
  })();

  function onView(el, run) {
    if (reduced || !window.IntersectionObserver) return run();
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        io.disconnect();
        run();
      }
    }, {threshold: 0.25});
    io.observe(el);
  }

  // 先计算完整路径，只让浏览器揭开线条，不在每一帧重新排版。
  (function curve() {
    const svg = $('#curve');
    const reviews = [];
    let last = 0, S = fsrs.initS(3), D = fsrs.initD(3);
    const end = 60;
    while (last + Math.round(S) < end) {
      const interval = Math.round(S);
      last += interval;
      reviews.push({day:last, stability:S});
      S = fsrs.nextS(D, S, fsrs.R(interval, S), 3);
      D = fsrs.nextD(D, 3);
    }
    const segments = [...reviews, {day:end, stability:S}];
    let played = false;
    function draw() {
      const w = svg.clientWidth, h = svg.clientHeight;
      const left = w < 520 ? 38 : 58, right = w - (w < 520 ? 20 : 36);
      const x = day => left + day / end * (right - left);
      const y = r => 40 + (1-r) * (h - 78) / 0.6;
      svg.replaceChildren();
      const label = (px, py, str, anchor='middle', cls='') => {
        svgEl('text',{x:px,y:py,'text-anchor':anchor,class:cls},svg).textContent=str;
      };
      const line = (x1,y1,x2,y2,stroke,dash='') =>
        svgEl('line',{x1,y1,x2,y2,stroke,'stroke-dasharray':dash},svg);
      const sample = (from,to,stability) => {
        const pts = [];
        for(let t=from;t<=to;t+=.25) pts.push(x(t).toFixed(2)+','+y(fsrs.R(t-from,stability)).toFixed(2));
        return pts.join(' L');
      };
      for (const pct of [100,90,80,60,40]) {
        const py=y(pct/100);
        line(left,py,right,py,pct===90?'var(--red)':'var(--line)',pct===90?'4 5':'');
        label(left-7,py+4,pct+'%','end',pct===90?'review':'');
      }
      for (let d=0;d<=end;d+=w<520?20:10) label(x(d),h-12,en ? 'Day '+d : d?d+' 天':'学会');
      const attrs = {fill:'none','stroke-linejoin':'round','stroke-linecap':'round'};
      svgEl('path',{...attrs,d:'M'+sample(0,end,fsrs.initS(3)),stroke:'var(--axis)','stroke-dasharray':'4 6','stroke-width':2},svg);
      label(right-2,y(fsrs.R(end-6, fsrs.initS(3)))-9,en?'No reviews':'不复习','end');
      label(right,y(1)-15,en?'With reviews':'按时复习','end','line-title');
      let start=0, pathData='';
      for(const seg of segments) {
        pathData+=(start?' L':'M')+sample(start,seg.day,seg.stability);
        start=seg.day;
      }
      const ink=svgEl('path',{...attrs,d:pathData,stroke:'var(--green)','stroke-width':3,pathLength:1},svg);
      const length=ink.getTotalLength();
      const duration=3900;
      if(!played && !reduced) {
        ink.style.strokeDasharray='1 1';
        ink.style.strokeDashoffset='1';
      }
      const markers=reviews.map(({day},i)=>{
        const g=svgEl('g',{},svg);
        const px=x(day),py=y(fsrs.R(day-(reviews[i-1]?.day||0),reviews[i].stability));
        svgEl('circle',{cx:px,cy:py,r:4.5,fill:'var(--red)',stroke:'var(--card)','stroke-width':1.5},g);
        const title=svgEl('text',{x:px,y:py+23,'text-anchor':'middle',class:'review'},g);
        title.textContent=en ? 'Day '+day : w<520?day+'天':'第 '+day+' 天复习';
        if (!played && !reduced) g.style.opacity='0';
        // Locate the first point reaching the review day, before the vertical rise.
        let lo=0,hi=length;
        for(let k=0;k<15;k++) {
          const mid=(lo+hi)/2;
          if(ink.getPointAtLength(mid).x<px-.05) lo=mid; else hi=mid;
        }
        return {g,delay:duration*hi/length};
      });
      return () => {
        played=true;
        ink.style.strokeDashoffset='0';
        if(!reduced) ink.animate([{strokeDashoffset:'1'},{strokeDashoffset:'0'}],{duration});
        for (const {g,delay} of markers) {
          g.style.opacity='1';
          if(!reduced) g.animate([{opacity:0},{opacity:1}],{duration:200,delay,fill:'backwards'});
        }
      };
    }
    let play=draw(), width=svg.clientWidth, height=svg.clientHeight;
    new ResizeObserver(()=>{
      if(width===svg.clientWidth && height===svg.clientHeight) return;
      width=svg.clientWidth; height=svg.clientHeight; play=draw();
    }).observe(svg);
    onView(svg,()=>play());
  })();

  // Keep the question and controls in place while the explanation appears.
  $$('.viz').forEach(card=>{
    const button=$('.answer-toggle',card);
    const answer=$('.solution',card);
    card.addEventListener('click', e=>{
      if(!e.target.closest('.answer-toggle,.question,.question-art')) return;
      card.classList.add('reveal-ready');
      const open=card.classList.toggle('show-answer');
      button.setAttribute('aria-expanded',String(open));
      answer.setAttribute('aria-hidden',String(!open));
      $('span',button).textContent=en ? (open?'Hide answer':'Show answer') : (open?'收起答案':'显示答案');
      card.dispatchEvent(new CustomEvent('answerchange',{detail:open}));
    });
  });

  // 二分查找。每一行只留下上一次比较后仍有可能的数字。
  (function binarySearch() {
    const numbers = [2,5,7,11,15,19,23];
    const route = $('#route'), choices = $('#choices'), steps = $('#steps');
    const x = (i,n) => 260 + (i-(n-1)/2)*66;
    const y = row => 49 + row*91;
    const chip = (parent,n,cx,cy) => {
      const group = svgEl('g', {class:'node',transform:'translate('+cx+' '+cy+')'}, parent);
      svgEl('rect',{x:-25,y:-23,width:50,height:46,rx:11},group);
      svgEl('text',{y:0},group).textContent = n;
      return group;
    };
    const card=choices.closest('.viz');
    let target=15;
    const nodes = numbers.map((n,i) => {
      const g = chip(choices,n,x(i,7),y(0));
      g.setAttribute('role','button');
      g.setAttribute('aria-label',(en?'Find ':'查找 ')+n);
      g.setAttribute('tabindex','0');
      g.onclick = () => { if(!card.classList.contains('show-answer')) present(n); };
      g.onkeydown = e => {
        if (e.key==='Enter' || e.key===' ') { e.preventDefault(); g.onclick(); }
      };
      return g;
    });

    function present(n) {
      target=n;
      $('#target').textContent=n;
      $('#lookup text').textContent=n;
      route.replaceChildren();
      steps.replaceChildren();
      $('#search-tree').style.transform='translateY(111px)';
      nodes.forEach((g,i)=>{
        g.setAttribute('class','node'+(numbers[i]===n?' hit':''));
        g.setAttribute('aria-pressed',String(numbers[i]===n));
        g.setAttribute('aria-label',(en?'Find ':'查找 ')+numbers[i]);
        g.setAttribute('tabindex','0');
        g.setAttribute('role','button');
      });
    }
    function search() {
      const animate=!reduced;
      const compared=[];
      nodes.forEach(g=>{
        for (const key of ['role','aria-pressed','tabindex','aria-label']) g.removeAttribute(key);
      });
      route.replaceChildren();
      steps.replaceChildren();
      $('#target').textContent = target;
      const log = [];
      let list = numbers;
      for (let i=0;list.length;i++) {
        const mid = (list.length-1)/2, value = list[mid];
        compared.push(value);
        const found = target === value, right = value < target;
        const cy = y(i), row = i ? svgEl('g',{},steps) : choices;
        const delay = i*800;
        list.forEach((n,j) => {
          const g = i ? chip(row,n,x(j,list.length),cy) : nodes[j];
          const state = j===mid ? (found?'hit':'mid') : found || (j<mid)===right ? 'excluded':'';
          g.setAttribute('class','node '+state);
        });
        if(animate && !reduced && i) row.animate([{opacity:0,transform:'translateY(-8px)'},{opacity:1,transform:'none'}],
          {delay:delay-80,duration:350,fill:'backwards',easing:'ease-out'});
        if(found) {
          $('#search-tree').style.transform='translateY('+((2-i)*45)+'px)';
          const result = svgEl('g',{},route);
          svgEl('rect',{x:230,y:cy-28,width:60,height:56,rx:15,fill:'none',stroke:'var(--red)'},result);
          if (animate && !reduced) result.animate([{opacity:0},{opacity:1}],{duration:300,delay,fill:'backwards'});
          break;
        }
        log.push(value+(en ? (right?' is too low. Go right':' is too high. Go left') : (right?' 偏小，往右找':' 偏大，往左找')));
        const next = right ? list.slice(mid+1) : list.slice(0,mid);
        const center = 260 + (right?1:-1)*(mid+1)*33;
        const half = (mid-1)*33+24;
        const group = svgEl('g',{},route);
        svgEl('path',{d:'M'+(center-half)+' '+(cy+29)+'v6h'+2*half+'v-6'},group);
        const connector = svgEl('path',{d:'M'+center+' '+(cy+35)+' C'+center+' '+(cy+57)+' 260 '+(cy+40)+' 260 '+(cy+65),class:'connector',pathLength:1},group);
        svgEl('text',{x:260+(right?-1:1)*100,y:cy+52},group).textContent=value+(right?' < ':' > ')+target;
        if(animate && !reduced) {
          group.animate([{opacity:0},{opacity:1}],{duration:180,delay:delay+220,fill:'backwards'});
          connector.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:380,delay:delay+340,fill:'backwards'});
          connector.style.strokeDasharray='1 1';
        }
        list = next;
      }
      $('#search-answer').textContent = compared.join(' → ');
      const stop = en ? '. ' : '。';
      $('#search-log').textContent = log.length
        ? log.join(stop)+stop.trim()
        : en ? '11 is the middle number. One comparison is enough.' : '第 1 次就找到了。11 正好在中间。';
    }
    present(target);
    card.addEventListener('answerchange',e=>e.detail?search():present(target));
  })();

  (function sine() {
    const plot = $('#sine');
    const tau = Math.PI*2;
    const point = (a,r) => [110+r*Math.cos(a),138-r*Math.sin(a)];
    $('#ticks').setAttribute('d',Array.from({length:72},(_,i)=>{
      const a=i*tau/72;
      return 'M'+point(a,82)+'L'+point(a,i%3===0?89:85);
    }).join(''));
    const wave = Array.from({length:261},(_,i)=>(i?'L':'M')+(222+i)+' '+(138-78*Math.sin(tau*i/260))).join('');
    $('#guide').setAttribute('d',wave);
    $('#trace').setAttribute('d',wave);
    $('#wave').setAttribute('d',wave+'Z');
    let frame, degrees;
    function draw(deg) {
      degrees=clamp(deg,0,360);
      $('#reference').style.opacity=String(clamp(1-Math.abs(degrees-150)/12,0,1));
      const a=degrees*tau/360;
      const [cx,cy]=point(a,78), px=222+260*degrees/360;
      $('#sine-clip rect').setAttribute('width',px-222);
      $('#sector').setAttribute('d','M110 138H134A24 24 0 '+(a>Math.PI?1:0)+' 0 '+point(a,24)+'Z');
      $('#radius').setAttribute('d','M110 138L'+cx+' '+cy);
      $('#project').setAttribute('d','M'+cx+' '+cy+'H'+px);
      $('#heights').setAttribute('d','M'+cx+' 138V'+cy+'M'+px+' 138V'+cy);
      $('#orbit-dot').setAttribute('cx',cx);
      $('#sine-dot').setAttribute('cx',px);
      $('#orbit-dot').setAttribute('cy',cy);
      $('#sine-dot').setAttribute('cy',cy);
      const d = Math.round(degrees);
      if (plot.getAttribute('aria-valuenow')!==String(d) || !$('#angle-readout').textContent) {
        plot.setAttribute('aria-valuenow',d);
        $('#angle-readout').textContent='θ = '+d+'°';
        $('#sin-readout').textContent=d===150?'sin θ = ½':'sin θ ≈ '+Number(Math.sin(d*tau/360).toFixed(2));
      }
    }
    plot.closest('.viz').addEventListener('answerchange',e=>{
      cancelAnimationFrame(frame);
      if (!e.detail) return;
      if(reduced) return draw(150);
      const start=performance.now();
      function step(t) {
        const p=clamp((t-start)/2000,0,1);
        draw(150*(1-Math.cos(Math.PI*p))/2);
        if(p<1 && !reduced) frame=requestAnimationFrame(step);
      }
      frame=requestAnimationFrame(step);
    });
    let useCircle=false;
    function drag(e) {
      if(!plot.hasPointerCapture(e.pointerId)) return;
      cancelAnimationFrame(frame);
      const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(plot.getScreenCTM().inverse());
      if(e.type==='pointerdown') useCircle=pt.x<207;
      draw(useCircle ? (Math.atan2(138-pt.y,pt.x-110)*360/tau+360)%360 : (pt.x-222)*360/260);
    }
    plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);drag(e);};
    plot.onpointermove=drag;
    plot.onkeydown=e=>{
      const keys={ArrowRight:5,ArrowLeft:-5,ArrowUp:5,ArrowDown:-5,Home:-360,End:360};
      if(!(e.key in keys)) return;
      e.preventDefault();
      cancelAnimationFrame(frame);
      draw(Math.round(degrees)+keys[e.key]);
    };
  })();

  // 平移三块三角形，完全保留各自的形状、大小和方向。
  (function proof(){
    const pieces=$$('#pieces > g');
    const positions=[[0,84],[-84,-112],[112,0]];
    const squares=$('#squares');
    function arrange(animate) {
      pieces.forEach((piece,i)=>{
        const [dx,dy]=positions[i];
        const end='translate('+dx+'px,'+dy+'px)';
        piece.style.transform=end;
        piece.getAnimations().forEach(a=>a.cancel());
        if (animate && !reduced) piece.animate([{transform:'translate(0,0)'},{transform:end}],{
          duration:1150, delay:i===1?550:1450, fill:'backwards', easing:'cubic-bezier(.55,0,.2,1)'
        });
      });
      squares.getAnimations().forEach(a=>a.cancel());
      if (animate && !reduced) squares.animate([{opacity:0},{opacity:1}],{delay:2370,duration:420,fill:'backwards'});
    }
    $('.geometry').onclick=()=>arrange(true);
    $('.geometry').closest('.viz').addEventListener('answerchange',e=>{ if(e.detail) arrange(true); });
  })();
})();
