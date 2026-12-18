import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { BotShareReview } from '../../../../../shared/bots/bot-share-received'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { NewBotDialog } from '../NewBotDialog'
import { BotShareReviewDialog } from './BotShareReviewDialog'
import { closeBotFileImport, openBotFileImport, requestBotFileImport } from './bot-file-import-open'

type ImportFailure = 'invalid' | 'unsupported' | 'secret' | 'failed'

function failureCopy(status: ImportFailure): { title: string; description: string } {
  switch (status) {
    case 'unsupported':
      return {
        title: translate(
          'bots.fileImport.unsupported',
          'This Bot file was made by a newer Orca. Update Orca and try again.'
        ),
        description: translate(
          'bots.fileImport.unsupportedDetail',
          'Your Orca does not change the file. Nothing was imported or created.'
        )
      }
    case 'secret':
      return {
        title: translate(
          'bots.fileImport.secret',
          'This Bot file contains what looks like a credential or secret. Ask the sender to remove it and import the file again. No bot was created.'
        ),
        description: translate(
          'bots.fileImport.secretDetail',
          'Orca blocked the file before showing or creating anything.'
        )
      }
    case 'invalid':
      return {
        title: translate('bots.fileImport.invalid', 'This is not a valid, intact Orca Bot file.'),
        description: translate(
          'bots.fileImport.invalidDetail',
          'The file is damaged or not an .orca-bot file. Nothing was imported or created.'
        )
      }
    case 'failed':
      return {
        title: translate('bots.fileImport.failed', 'Orca could not read this Bot file.'),
        description: translate(
          'bots.fileImport.failedDetail',
          'Try again or choose another file. No bot was created.'
        )
      }
  }
}

function CheckingDialog(): React.JSX.Element {
  const t = useTranslate()
  const titleRef = useRef<HTMLHeadingElement>(null)
  return (
    <Dialog open onOpenChange={(next) => !next && closeBotFileImport()}>
      <DialogContent
        className="max-w-sm sm:max-w-sm"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          titleRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle
            ref={titleRef}
            tabIndex={-1}
            className="flex items-center gap-2 outline-none"
          >
            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
            {t('bots.fileImport.checking', 'Checking Bot file…')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'bots.fileImport.checkingDetail',
              'Orca is checking the file before showing what it contains. Nothing is created yet.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeBotFileImport}>
            {t('bots.share.cancel', 'Cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImportErrorDialog({
  status,
  onChooseAgain,
  onClose
}: {
  status: ImportFailure
  onChooseAgain: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const copy = failureCopy(status)
  const titleRef = useRef<HTMLHeadingElement>(null)
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="max-w-sm sm:max-w-sm"
        // Keep focus on the explanation, not a destructive Control or the hidden menu behind it.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          titleRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {copy.title}
          </DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-wrap">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('bots.share.cancel', 'Cancel')}
          </Button>
          <Button type="button" onClick={onChooseAgain}>
            {t('bots.fileImport.chooseAgain', 'Choose another file…')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BotFileImportFlow({ request }: { request: number }): React.JSX.Element | null {
  const t = useTranslate()
  const [step, setStep] = useState<
    | { kind: 'choosing' }
    | { kind: 'error'; status: ImportFailure }
    | { kind: 'review' | 'create'; review: BotShareReview }
  >({ kind: 'choosing' })
  const [toolIds, setToolIds] = useState<string[]>([])
  const reviewIdRef = useRef<string | null>(null)
  reviewIdRef.current =
    step.kind === 'review' || step.kind === 'create' ? step.review.reviewId : null

  const discard = (reviewId: string): void => {
    void window.api.botFiles.discardImport({ reviewId }).catch(() => undefined)
  }

  useEffect(
    () => () => {
      if (reviewIdRef.current) {
        discard(reviewIdRef.current)
      }
    },
    []
  )

  useEffect(() => {
    let current = true
    setStep({ kind: 'choosing' })
    setToolIds([])
    void requestBotFileImport(request).then(
      (result) => {
        if (!current) {
          return
        }
        if (result.status === 'ready') {
          setToolIds([])
          setStep({ kind: 'review', review: result.review })
          return
        }
        if (result.status === 'cancelled') {
          closeBotFileImport()
          return
        }
        setStep({ kind: 'error', status: result.status })
      },
      () => {
        if (current) {
          setStep({ kind: 'error', status: 'failed' })
        }
      }
    )
    return () => {
      current = false
    }
  }, [request])

  if (step.kind === 'choosing') {
    return <CheckingDialog />
  }
  if (step.kind === 'error') {
    return (
      <ImportErrorDialog
        status={step.status}
        onChooseAgain={() => {
          setStep({ kind: 'choosing' })
          openBotFileImport()
        }}
        onClose={closeBotFileImport}
      />
    )
  }
  if (step.kind === 'review') {
    const review = step.review
    return (
      <BotShareReviewDialog
        review={review}
        toolIds={toolIds}
        onToolIdsChange={setToolIds}
        updated={false}
        onCreate={() => setStep({ kind: 'create', review })}
        onReviewAgain={() => {}}
        onClose={() => {
          discard(review.reviewId)
          closeBotFileImport()
        }}
      />
    )
  }
  const createReview = step.review
  return (
    <NewBotDialog
      open
      hosts={[LOCAL_EXECUTION_HOST_ID]}
      origin={t('bots.fileImport.origin', 'From a Bot file')}
      fromShare={{
        review: createReview,
        toolIds,
        onBack: () => setStep({ kind: 'review', review: createReview }),
        onMoved: (reason) => {
          if (reason === 'expired') {
            toast.error(
              t(
                'bots.fileImport.expired',
                'This review expired. Your form is kept; close it and choose the Bot file again to create the bot.'
              )
            )
            return
          }
          discard(createReview.reviewId)
          closeBotFileImport()
        }
      }}
      onOpenChange={(open, made) => {
        if (!open) {
          if (made) {
            toast.success(
              t('bots.fileImport.created', 'Created {{name}} from the Bot file.', {
                name: made.name
              })
            )
          }
          discard(createReview.reviewId)
          closeBotFileImport()
        }
      }}
    />
  )
}
