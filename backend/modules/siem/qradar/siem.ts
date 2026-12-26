import { sendSyslog, validateSyslog } from '../../../helpers/siemProtocols.ts'
import type { SiemModule } from '../../../models/siem.ts'

const qradar: SiemModule = { send: sendSyslog, validate: validateSyslog }

export default qradar
