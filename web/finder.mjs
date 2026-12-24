// View selection keeps the working data in memory. Opening a built-in
// example in its own tab never serializes local parameters or input files.
export function labEnglish() {
  return new URLSearchParams(location.search).get('lang')==='en'
}
export function rememberLanguage(english) {
  if (location.protocol==='file:') return
  const url=new URL(location.href)
  if (english) url.searchParams.set('lang','en')
  else url.searchParams.delete('lang')
  if (url.href!==location.href) history.replaceState(history.state,'',url.href)
}

export function findButton(english) {
  const text=english?'Find a view or example':'查找视图或示例'
  return '<button type="button" id="lab-find" aria-haspopup="dialog" aria-keyshortcuts="/" title="'+text+' (/)" aria-label="'+text+'">'+
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg></button>'
}

export function bindFinder(config) {
  function open() {
    const trigger=document.getElementById('lab-find')
    if (!trigger||trigger.disabled||document.querySelector('dialog[open]')) return
    const {english,views,examples,go}=config()
    const label=(zh,en)=>english?en:zh
    const panel=document.createElement('dialog')
    panel.id='lab-finder'
    panel.setAttribute('aria-labelledby','lab-find-title')
    const title=label('查找视图或示例','Find a view or example')
    panel.innerHTML='<div class="lf-top"><strong id="lab-find-title">'+title+'</strong><button type="button" aria-label="'+label('关闭','Close')+'">×</button></div>'+
      '<input type="search" autocomplete="off" spellcheck="false" aria-label="'+title+'" placeholder="'+label('用中文、英文或编号查找','Search by name or number')+'">'+
      '<div class="lf-count" aria-hidden="true"></div><div class="lf-sr" role="status" aria-atomic="true"></div><div class="lf-body"></div>'+
      '<div class="lf-foot">'+label('↑ ↓ 选择　Enter 打开　Esc 关闭','↑ ↓ Select　Enter Open　Esc Close')+'</div>'
    document.body.append(panel)
    const input=panel.querySelector('input')
    const body=panel.querySelector('.lf-body')
    const counter=panel.querySelector('.lf-count')
    const announcement=panel.querySelector('.lf-sr')
    let buttons=[],selected=-1
    function choose(j) {
      if (!buttons.length) return
      if (selected>=0) buttons[selected].classList.remove('lf-current')
      selected=(j+buttons.length)%buttons.length
      const item=buttons[selected]
      item.classList.add('lf-current')
      announcement.textContent=(selected+1)+' / '+buttons.length+' · '+
        item.querySelector('b').textContent+(item.tagName==='A'?label(' · 在新标签页打开',' · Open in a new tab'):'')
      item.scrollIntoView({block:'nearest'})
    }
    function filter() {
      body.replaceChildren()
      buttons=[]
      selected=-1
      const terms=input.value.trim().toLowerCase().split(/\s+/)
      for (const [rows,example,heading] of [[views,false,label('当前工程','This project')],
        [examples,true,label('内置示例 · 在新标签页打开','Examples · open in a new tab')]]) {
        let first=true
        rows.forEach(([key,zh,en],i)=>{
          const number=String(i+1).padStart(2,'0')
          const match=[number,zh,en,key].join(' ').toLowerCase()
          if (!terms.every(term=>match.includes(term))) return
          if (first) {
            const h=document.createElement('div')
            h.className='lf-group'
            h.textContent=heading
            body.append(h)
            first=false
          }
          const btn=document.createElement(example?'a':'button')
          if (example) {
            const url=new URL(location.href)
            url.search=english?'?lang=en':''
            url.hash=key
            btn.href=url.href
            btn.rel='noopener noreferrer'
            btn.target='_blank'
            btn.addEventListener('click',()=>panel.close())
          } else {
            btn.type='button'
            btn.addEventListener('click',()=>{panel.close();go(key)})
          }
          const mark=document.createElement('span')
          mark.textContent=number
          const text=document.createElement('b')
          text.textContent=label(zh,en)
          const hint=document.createElement('small')
          hint.textContent=example?'↗':key
          btn.append(mark,text,hint)
          btn.className='lf-row'
          body.append(btn)
          buttons.push(btn)
        })
      }
      counter.textContent=buttons.length?(buttons.length+label(' 项结果',buttons.length===1?' result':' results')):label('没有匹配项，请换个关键词。','No matches. Try another term.')
      if (!buttons.length) announcement.textContent=counter.textContent
      body.scrollTop=0
      choose(0)
    }
    panel.querySelector('button').onclick=()=>panel.close()
    panel.addEventListener('click',e=>{
      if (e.target!==panel) return
      const box=panel.getBoundingClientRect()
      if (e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom) panel.close()
    })
    panel.addEventListener('close',()=>{
      panel.remove()
      if (document.activeElement===document.body) document.getElementById('lab-find')?.focus({preventScroll:true})
    },{once:true})
    panel.addEventListener('keydown',e=>{
      e.stopPropagation()
      if (e.isComposing||e.altKey||e.metaKey||e.ctrlKey) return
      if (e.key==='Escape') { e.preventDefault();panel.close();return }
      if ((e.key==='ArrowUp'||e.key==='ArrowDown')&&(e.target===input||buttons.includes(e.target))) {
        e.preventDefault()
        const n=buttons.indexOf(document.activeElement)
        choose((n>=0?n:selected)+(e.key==='ArrowDown'?1:-1))
        if (n>=0) buttons[selected]?.focus()
      } else if (e.key==='Enter'&&e.target===input) {
        e.preventDefault()
        buttons[selected]?.click()
      }
    })
    input.addEventListener('input',filter)
    panel.showModal()
    input.focus()
    filter()
  }
  document.addEventListener('click',e=>{if(e.target.closest('#lab-find')) open()})
  document.addEventListener('keydown',e=>{
    if (e.key!=='/'||e.defaultPrevented||e.repeat||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||
        e.target.isContentEditable||e.target.closest('input,select,textarea,dialog')) return
    e.preventDefault()
    open()
  })
}
