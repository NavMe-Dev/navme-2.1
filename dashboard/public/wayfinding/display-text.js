/* Plain display text only. Never use for IDs, URLs, HTML, or editable source. */
(function(root){
  root.WFDisplayText=function(value){
    return String(value??'')
      .replace(/^\s*```[^\n]*\n?/gm,'')
      .replace(/^\s*(?:#{1,6}\s+|>\s?)/gm,'')
      .replace(/^\s*(?:[-*_]\s*){3,}\s*$/gm,'')
      .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s*)?/gm,'')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g,'$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
      .replace(/(\*\*|__|~~)(.*?)\1/g,'$2')
      .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?]|$)/g,'$1$2')
      .replace(/`([^`]+)`/g,'$1')
      .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm,'')
      .replace(/^\s*\|(.+)\|\s*$/gm,(_,row)=>row.split('|').map(x=>x.trim()).join(' · '))
      .replace(/\s+[—–]\s+|\s+--+\s+/g,', ')
      .replace(/^\s*Draft\s*[·:—-]\s*based on tour images?\.?\s*$/gim,'')
      .replace(/\n{3,}/g,'\n\n').trim();
  };
})(globalThis);
