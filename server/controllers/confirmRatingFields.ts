import { Response } from 'express'
import required from '../lib/transactionFlow/validations/required'
import validDate from '../lib/transactionFlow/validations/validDate'
import futureDate from '../lib/transactionFlow/validations/futureDate'
import ValidationFunction from '../lib/transactionFlow/validations/validationFunction'
import {
  csraRiskToCategoryLabelMap,
  csraRiskToCategoryOrder,
  csraVulnerabilityCategoryLabelMap,
  csraVulnerabilityCategoryOrder,
} from '../data/csraApiTypes'
import FeComponentsService from '../services/feComponentsService'

export const requiredText =
  (message: string): ValidationFunction =>
  value =>
    typeof value === 'string' && value.trim() ? null : message

export const selectedCategories = <Category extends string>(
  value: unknown,
  categories: readonly Category[],
): Category[] => {
  let selections: unknown[] = []
  if (typeof value === 'string') selections = [value]
  else if (Array.isArray(value)) selections = value
  return selections.filter(
    (category): category is Category =>
      typeof category === 'string' && categories.some(allowedCategory => allowedCategory === category),
  )
}

const validateCategories =
  <Category extends string>(categories: readonly Category[], errorMessage: string): ValidationFunction =>
  value => {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) {
      return null
    }
    let selections: unknown[] | null = null
    if (typeof value === 'string') selections = [value]
    else if (Array.isArray(value)) selections = value
    if (
      !selections ||
      selections.some(selection => typeof selection !== 'string' || !categories.some(cat => cat === selection)) ||
      (selections.includes('NONE') && selections.length > 1)
    ) {
      return errorMessage
    }
    return null
  }

export const confirmRatingValidators = {
  nextReviewDate: {
    validators: [
      required('Enter or select a date'),
      validDate({
        WRONG_FORMAT: 'Enter the date in the correct format, for example, 17/5/2024',
        INCOMPLETE: 'Enter a full date, for example 17/5/2024',
        NON_EXISTENT: 'Enter a real date',
      }),
      futureDate('Select an available date from the calendar'),
    ],
  },
  riskTo: {
    validators: [
      required('Select who this person is a risk to'),
      validateCategories(csraRiskToCategoryOrder, 'Select valid groups this person is a risk to'),
    ],
  },
  ...Object.fromEntries(
    csraRiskToCategoryOrder
      .filter(cat => cat !== 'NONE')
      .map(cat => [
        `RISK_TO_${cat}_DETAILS`,
        {
          summaryPrefix: csraRiskToCategoryLabelMap[cat],
          validators: [requiredText('Enter details of who this person is a risk to')],
        },
      ]),
  ),
  vulnerabilities: {
    validators: [
      required('Select whether this person is part of a vulnerable or at risk group'),
      validateCategories(csraVulnerabilityCategoryOrder, 'Select valid vulnerable or at risk groups'),
    ],
  },
  ...Object.fromEntries(
    csraVulnerabilityCategoryOrder
      .filter(cat => cat !== 'NONE')
      .map(cat => [
        `VULNERABILITIES_${cat}_DETAILS`,
        {
          summaryPrefix: csraVulnerabilityCategoryLabelMap[cat],
          validators: [requiredText('Enter details of why this person is vulnerable or at risk')],
        },
      ]),
  ),
}

export function ratingCategoryFields(body: Record<string, unknown>): string[] {
  return [
    'riskTo',
    ...selectedCategories(body?.riskTo, csraRiskToCategoryOrder)
      .filter(cat => cat !== 'NONE')
      .map(cat => `RISK_TO_${cat}_DETAILS`),
    'vulnerabilities',
    ...selectedCategories(body?.vulnerabilities, csraVulnerabilityCategoryOrder)
      .filter(cat => cat !== 'NONE')
      .map(cat => `VULNERABILITIES_${cat}_DETAILS`),
  ]
}

export function populateRatingCategories(res: Response) {
  const { locals } = res
  const items = <Category extends string>(
    field: string,
    categories: readonly Category[],
    labels: Record<Category, string>,
    detailLabel: string,
    detailPrefix: string,
  ) => {
    const selected = selectedCategories(locals.values?.[field], categories)
    return categories.flatMap(cat => [
      ...(cat === 'NONE' ? [{ divider: 'or' }] : []),
      {
        value: cat,
        text: labels[cat],
        checked: selected.includes(cat),
        ...(cat === 'NONE'
          ? { behaviour: 'exclusive' }
          : {
              conditional: {
                html: FeComponentsService.getComponent('govukTextarea', {
                  id: `${detailPrefix}_${cat}_DETAILS`,
                  name: `${detailPrefix}_${cat}_DETAILS`,
                  classes: 'govuk-!-width-three-quarters',
                  label: { text: detailLabel },
                  value: locals.values?.[`${detailPrefix}_${cat}_DETAILS`],
                  errorMessage: locals.validationErrors?.[`${detailPrefix}_${cat}_DETAILS`],
                }),
              },
            }),
      },
    ])
  }
  locals.riskToItems = items(
    'riskTo',
    csraRiskToCategoryOrder,
    csraRiskToCategoryLabelMap,
    'Provide details of who this person is a risk to.',
    'RISK_TO',
  )
  locals.vulnerabilitiesItems = items(
    'vulnerabilities',
    csraVulnerabilityCategoryOrder,
    csraVulnerabilityCategoryLabelMap,
    'Provide details of why this person is vulnerable or at risk.',
    'VULNERABILITIES',
  )
}
