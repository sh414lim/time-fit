const entries=new Map();let identity=null;
export function procurementScope(key){if(identity!==key){entries.clear();identity=key;}}
export function readProcurementCache(key){const v=entries.get(key);if(!v)return null;entries.delete(key);entries.set(key,v);return v;}
export function writeProcurementCache(key,value){entries.delete(key);entries.set(key,value);while(entries.size>12)entries.delete(entries.keys().next().value);}
export function clearProcurementCache(){entries.clear();}
