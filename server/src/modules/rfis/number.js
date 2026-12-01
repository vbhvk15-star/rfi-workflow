export function formatRfiNumber(packageCode, layerCode, serialNo, revisionNo) {
  const base = `${packageCode}/${layerCode}/${String(serialNo).padStart(4, '0')}`
  return revisionNo === 0 ? base : `${base}/R${revisionNo}`
}
