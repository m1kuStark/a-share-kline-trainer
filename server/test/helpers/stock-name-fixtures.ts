/** Synthetic GBK name: 北交样例. Never reads or changes a user's TDX directory. */
export const fixtureStockName = '北交样例'
export const fixtureStockNameBytes = Buffer.from('b1b1bdbbd1f9c0fd', 'hex')

export function stockNameTnf(code = '920002', name = fixtureStockNameBytes): Buffer {
  const bytes = Buffer.alloc(180)
  bytes.write(code, 50, 'ascii')
  name.copy(bytes, 81)
  return bytes
}

export function stockNameDbf(code = '920002', name = fixtureStockNameBytes): Buffer {
  const fields = [{ name:'GPDM', length:6 }, { name:'GPMC', length:20 }]
  const header = 32 + fields.length * 32 + 1
  const record = 27
  const bytes = Buffer.alloc(header + record + 1)
  bytes[0] = 3
  bytes.writeUInt32LE(1, 4)
  bytes.writeUInt16LE(header, 8)
  bytes.writeUInt16LE(record, 10)
  fields.forEach((field, index) => {
    const offset = 32 + index * 32
    bytes.write(field.name, offset, 'ascii')
    bytes[offset + 11] = 0x43
    bytes[offset + 16] = field.length
  })
  bytes[header - 1] = 0x0d
  bytes[header] = 0x20
  bytes.write(code, header + 1, 'ascii')
  name.copy(bytes, header + 7)
  bytes[bytes.length - 1] = 0x1a
  return bytes
}

export function stockNamePttab(code = '920002', name = fixtureStockNameBytes): Buffer {
  return Buffer.concat([Buffer.from(`2,${code},`, 'ascii'), name, Buffer.from('\r\n')])
}
