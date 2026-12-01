export function el(tag,attrs={},...children){
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs||{})){
    if(value===null||value===undefined||value===false)continue;
    if(key.startsWith('on')&&typeof value==='function')node.addEventListener(key.slice(2).toLowerCase(),value);
    else if(key==='class'||key==='className')node.className=value;
    else if(['value','checked','disabled','readOnly','required','selected','hidden','multiple','maxLength'].includes(key))node[key]=value;
    else node.setAttribute(key,String(value));
  }
  for(const item of children.flat(Infinity))if(item!=null&&item!==false)node.append(item instanceof Node?item:String(item));
  return node;
}
