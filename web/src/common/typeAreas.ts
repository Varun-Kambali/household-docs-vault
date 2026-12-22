// The document kinds a checklist can hold, grouped by area in the vault's own order. Pinned to
// doctypes.py by a Python test.
export const TYPES_BY_AREA: Record<string, string[]> = {
  insurance: [
    'life_policy',
    'health_policy',
    'vehicle_policy',
    'home_policy',
    'travel_policy',
    'gadget_policy',
    'accident_policy',
  ],
  purchases: [
    'tax_invoice',
    'warranty_card',
    'extended_warranty',
    'amc',
    'appliance_service_record',
  ],
  identity: [
    'aadhaar',
    'pan',
    'passport',
    'voter_id',
    'driving_licence',
    'birth_certificate',
    'marriage_certificate',
  ],
  vehicle: ['registration_certificate', 'puc_certificate', 'fastag', 'vehicle_service_record'],
  work: [
    'payslip',
    'offer_letter',
    'appointment_letter',
    'appraisal_letter',
    'relieving_letter',
    'experience_letter',
  ],
  education: ['certificate', 'marksheet', 'degree'],
  tax: ['form_16', 'itr_acknowledgement', 'tax_proof'],
  cards: ['card_front', 'card_statement', 'card_welcome_letter'],
  medical: [
    'prescription',
    'lab_report',
    'scan_photo',
    'scan_report',
    'discharge_summary',
    'hospital_bill',
    'visit_recording',
  ],
  property: ['sale_deed', 'khata', 'property_tax_receipt', 'encumbrance_certificate'],
  rent: ['rent_agreement'],
  utilities: ['utility_bill'],
}

// The area a kind of document is filed in, or undefined for one that is not filed (unsorted).
export function areaOf(docType: string): string | undefined {
  return Object.keys(TYPES_BY_AREA).find((area) => TYPES_BY_AREA[area]!.includes(docType))
}
