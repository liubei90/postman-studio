/** Reference dialog for HTTP-file syntax, variables, response captures and script modules. */

import type { ReactNode } from 'react'
import { Braces, FileCode2, Globe2, Info, Lock, Send } from 'lucide-react'
import { t } from '../i18n'
import { Modal } from './Modal'

/** Props for the HTTP-file help dialog. */
export interface HttpFileHelpModalProps {
  onClose: () => void
}

interface HttpFileHelpSection {
  id: string
  title: string
  icon: ReactNode
  lead: string
  points: string[]
  example: string
}

/**
 * Show grouped HTTP-file usage guidance with copyable examples.
 * @param props - Close handler.
 * @returns Modal dialog rendered in a portal.
 */
export function HttpFileHelpModal({ onClose }: HttpFileHelpModalProps): ReactNode {
  const sections: HttpFileHelpSection[] = [
    {
      id: 'requests',
      title: t('httpFile.help.requests.title'),
      icon: <Send size={15} />,
      lead: t('httpFile.help.requests.lead'),
      points: [
        t('httpFile.help.requests.point.run'),
        t('httpFile.help.requests.point.separator'),
        t('httpFile.help.requests.point.save'),
        t('httpFile.help.requests.point.fold'),
      ],
      example: t('httpFile.help.requests.example'),
    },
    {
      id: 'variables',
      title: t('httpFile.help.variables.title'),
      icon: <Braces size={15} />,
      lead: t('httpFile.help.variables.lead'),
      points: [
        t('httpFile.help.variables.point.quotes'),
        t('httpFile.help.variables.point.dynamic'),
        t('httpFile.help.variables.point.hover'),
        t('httpFile.help.variables.point.comments'),
      ],
      example: t('httpFile.help.variables.example'),
    },
    {
      id: 'responses',
      title: t('httpFile.help.responses.title'),
      icon: <Globe2 size={15} />,
      lead: t('httpFile.help.responses.lead'),
      points: [
        t('httpFile.help.responses.point.name'),
        t('httpFile.help.responses.point.paths'),
        t('httpFile.help.responses.point.cache'),
      ],
      example: t('httpFile.help.responses.example'),
    },
    {
      id: 'scripts',
      title: t('httpFile.help.scripts.title'),
      icon: <FileCode2 size={15} />,
      lead: t('httpFile.help.scripts.lead'),
      points: [
        t('httpFile.help.scripts.point.define'),
        t('httpFile.help.scripts.point.send'),
        t('httpFile.help.scripts.point.result'),
        t('httpFile.help.scripts.point.globals'),
        t('httpFile.help.scripts.point.body'),
        t('httpFile.help.scripts.point.base64'),
        t('httpFile.help.scripts.point.object'),
        t('httpFile.help.scripts.point.hover'),
      ],
      example: t('httpFile.help.scripts.example'),
    },
    {
      id: 'ssl',
      title: t('httpFile.help.ssl.title'),
      icon: <Lock size={15} />,
      lead: t('httpFile.help.ssl.lead'),
      points: [
        t('httpFile.help.ssl.point.directive'),
        t('httpFile.help.ssl.point.trust'),
      ],
      example: t('httpFile.help.ssl.example'),
    },
  ]

  return (
    <Modal
      title={t('httpFile.help.title')}
      onClose={onClose}
      size="xlarge"
      footer={<button type="button" className="pm-btn" onClick={onClose}>{t('common.close')}</button>}
    >
      <div className="pm-httpguide">
        {sections.map(section => (
          <section className="pm-httpguide-section" key={section.id} aria-labelledby={`httpfile-guide-${section.id}`}>
            <div className="pm-httpguide-copy">
              <h3 className="pm-httpguide-heading" id={`httpfile-guide-${section.id}`}>
                <span className="pm-httpguide-icon">{section.icon}</span>
                {section.title}
              </h3>
              <p className="pm-httpguide-lead">{section.lead}</p>
              <ul className="pm-httpguide-list">
                {section.points.map(point => <li key={point}>{point}</li>)}
              </ul>
            </div>
            <div className="pm-httpguide-example">
              <div className="pm-httpguide-example-title">{t('httpFile.help.example')}</div>
              <pre className="pm-code-output pm-httpguide-code">{section.example}</pre>
            </div>
          </section>
        ))}
        <p className="pm-httpguide-footnote">
          <Info size={13} />
          {t('httpFile.help.footnote')}
        </p>
      </div>
    </Modal>
  )
}
