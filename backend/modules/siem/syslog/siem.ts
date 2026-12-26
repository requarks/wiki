import { sendSyslog, validateSyslog } from '../../../helpers/siemProtocols.ts'
import type { SiemModule } from '../../../models/siem.ts'

const syslog: SiemModule = { send: sendSyslog, validate: validateSyslog }

export default syslog
