export const en = {
  serviceName: 'Get a copy of a final order or decree absolute',
  titleSuffix: ' – GOV.UK',
  back: 'Back',
  continue: 'Continue',
  signOut: 'Sign out',
  yes: 'Yes',
  no: 'No',
  errorTitlePrefix: 'Error: ',
  errorSummaryTitle: 'There is a problem',
  phase: {
    label: 'Beta',
    beforeLink: 'This is a new service – your ',
    linkText: 'feedback',
    afterLink: ' will help us to improve it.',
    linkUrl: 'https://www.smartsurvey.co.uk/s/NFD_Feedback/',
  },
  caseDetails: 'Case details',
  caseLabels: {
    reference: 'Case number',
    document: 'Document',
    names: 'Names on the case',
    finalisedOn: 'Date finalised',
  },
  documents: {
    finalOrder: 'Final order',
    decreeAbsolute: 'Decree absolute',
  },
  namesOnCase: (firstName: string, lastName: string, respondent: string): string =>
    `${firstName} ${lastName} and ${respondent}`,
  payment: {
    caption: 'Demo payment',
    total: 'Total amount',
    amount: '£14.00',
  },
};

export const cy = en;
