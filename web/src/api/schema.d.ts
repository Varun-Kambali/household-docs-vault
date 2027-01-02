// Generated from the API by web/scripts/generate-types.ts. Do not edit by hand:
// change the API, then run `npm run types` in web/.
export interface paths {
  '/cal/{token}.ics': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Calendar Feed */
    get: operations['calendar_feed_cal__token__ics_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    /** Calendar Feed Head */
    head: operations['calendar_feed_head_cal__token__ics_head']
    patch?: never
    trace?: never
  }
  '/healthz': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Healthz */
    get: operations['healthz_healthz_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/activity': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Activity */
    get: operations['activity_v1_activity_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/activity/days': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Activity Days */
    get: operations['activity_days_v1_activity_days_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/calendar-links': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Make Calendar Link */
    post: operations['make_calendar_link_v1_calendar_links_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/calendar-links/earlier': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Earlier Calendar Links */
    get: operations['earlier_calendar_links_v1_calendar_links_earlier_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/calendar-links/{token_hash}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Cancel Calendar Link */
    delete: operations['cancel_calendar_link_v1_calendar_links__token_hash__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/cards': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Upload Card */
    post: operations['upload_card_v1_cards_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/coming-up': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Coming Up */
    get: operations['coming_up_v1_coming_up_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/devices': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Devices */
    get: operations['devices_v1_devices_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/devices/{device_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** End Device */
    delete: operations['end_device_v1_devices__device_id__delete']
    options?: never
    head?: never
    /** Rename */
    patch: operations['rename_v1_devices__device_id__patch']
    trace?: never
  }
  '/v1/devices/{device_id}/person': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /**
     * Whose
     * @description Say whose phone it is: a phone for itself, the Mac for any. Activity keeps each change,
     *     so a paper changed under the wrong name can be traced.
     */
    put: operations['whose_v1_devices__device_id__person_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Document */
    get: operations['document_v1_documents__doc_id__get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/file': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Document File */
    get: operations['document_file_v1_documents__doc_id__file_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/move': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Move */
    post: operations['move_v1_documents__doc_id__move_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/notes': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Notes Get */
    get: operations['notes_get_v1_documents__doc_id__notes_get']
    /** Notes Put */
    put: operations['notes_put_v1_documents__doc_id__notes_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/pages/{page}.png': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Document Page */
    get: operations['document_page_v1_documents__doc_id__pages__page__png_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/pages/{page}/lines': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Document Lines */
    get: operations['document_lines_v1_documents__doc_id__pages__page__lines_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/remove': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Remove Document */
    post: operations['remove_document_v1_documents__doc_id__remove_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/retype': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Proposal */
    get: operations['proposal_v1_documents__doc_id__retype_get']
    put?: never
    /** Ask */
    post: operations['ask_v1_documents__doc_id__retype_post']
    /** Drop */
    delete: operations['drop_v1_documents__doc_id__retype_delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/reveal': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Reveal */
    post: operations['reveal_v1_documents__doc_id__reveal_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/secret': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Reveal Card Secret */
    post: operations['reveal_card_secret_v1_documents__doc_id__secret_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/documents/{doc_id}/undo': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Undo Document */
    post: operations['undo_document_v1_documents__doc_id__undo_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/emergency-sheet': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Emergency Sheet */
    get: operations['emergency_sheet_v1_emergency_sheet_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/google-calendar': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Google Calendar */
    get: operations['google_calendar_v1_google_calendar_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/inbox/progress': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Progress */
    get: operations['progress_v1_inbox_progress_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/items/{item_id}/file': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Item File */
    get: operations['item_file_v1_items__item_id__file_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/items/{item_id}/pages/{page}.png': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Item Page */
    get: operations['item_page_v1_items__item_id__pages__page__png_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/items/{item_id}/pages/{page}/lines': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Item Lines */
    get: operations['item_lines_v1_items__item_id__pages__page__lines_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/items/{item_id}/retry': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Retry */
    post: operations['retry_v1_items__item_id__retry_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/needs-a-look': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Needs A Look */
    get: operations['needs_a_look_v1_needs_a_look_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/needs-a-look/answer-many': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Answer Many */
    post: operations['answer_many_v1_needs_a_look_answer_many_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/needs-a-look/{item_id}/answer': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Answer */
    post: operations['answer_v1_needs_a_look__item_id__answer_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/needs-a-look/{item_id}/undo': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Undo Item */
    post: operations['undo_item_v1_needs_a_look__item_id__undo_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/needs-a-look/{item_id}/unlock': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Unlock */
    post: operations['unlock_v1_needs_a_look__item_id__unlock_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/papers': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Paper Statuses */
    get: operations['paper_statuses_v1_papers_get']
    put?: never
    /** Upload Paper */
    post: operations['upload_paper_v1_papers_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/papers/recent': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Recent Papers */
    get: operations['recent_papers_v1_papers_recent_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/people': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** People */
    get: operations['people_v1_people_get']
    put?: never
    /** Add */
    post: operations['add_v1_people_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/people/{person_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Remove */
    delete: operations['remove_v1_people__person_id__delete']
    options?: never
    head?: never
    /** Change */
    patch: operations['change_v1_people__person_id__patch']
    trace?: never
  }
  '/v1/people/{person_id}/move-papers': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Move Papers */
    post: operations['move_papers_v1_people__person_id__move_papers_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/people/{person_id}/what-we-have': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** What We Have */
    get: operations['what_we_have_v1_people__person_id__what_we_have_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/people/{person_id}/what-we-have/reveal': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Reveal What We Have */
    post: operations['reveal_what_we_have_v1_people__person_id__what_we_have_reveal_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/push/key': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Push Key */
    get: operations['push_key_v1_push_key_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/push/subscription': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /** Put Push Subscription */
    put: operations['put_push_subscription_v1_push_subscription_put']
    post?: never
    /** Delete Push Subscription */
    delete: operations['delete_push_subscription_v1_push_subscription_delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/reminders': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Remind Me */
    post: operations['remind_me_v1_reminders_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/reminders/custom/{reminder_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Remove Custom */
    delete: operations['remove_custom_v1_reminders_custom__reminder_id__delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/reminders/{key}/done': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Done */
    post: operations['done_v1_reminders__key__done_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/reminders/{key}/snooze': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Snooze */
    post: operations['snooze_v1_reminders__key__snooze_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/reminders/{key}/state': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    post?: never
    /** Clear State */
    delete: operations['clear_state_v1_reminders__key__state_delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/search': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Search */
    post: operations['search_v1_search_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/search/list': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Search List */
    post: operations['search_list_v1_search_list_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/secrets/create': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Secrets Create */
    post: operations['secrets_create_v1_secrets_create_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/secrets/status': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Secrets Status */
    get: operations['secrets_status_v1_secrets_status_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/secrets/unlock': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Secrets Unlock */
    post: operations['secrets_unlock_v1_secrets_unlock_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/serve-check': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Serve Check */
    get: operations['serve_check_v1_serve_check_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/session': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Session Status */
    get: operations['session_status_v1_session_get']
    put?: never
    /** Sign In */
    post: operations['sign_in_v1_session_post']
    /** Sign Out */
    delete: operations['sign_out_v1_session_delete']
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/settings/checklist': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Checklist */
    get: operations['get_checklist_v1_settings_checklist_get']
    /** Put Checklist */
    put: operations['put_checklist_v1_settings_checklist_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/settings/reminders': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Settings */
    get: operations['get_settings_v1_settings_reminders_get']
    /**
     * Put Settings
     * @description Replace the whole leads map: a rule left out goes back to its default, so the
     *     settings dialog sends every rule.
     */
    put: operations['put_settings_v1_settings_reminders_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/settings/summary': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Get Summary Settings */
    get: operations['get_summary_settings_v1_settings_summary_get']
    /** Put Summary Settings */
    put: operations['put_summary_settings_v1_settings_summary_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Visit List */
    get: operations['visit_list_v1_visits_get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    /** Visit Get */
    get: operations['visit_get_v1_visits__doc_id__get']
    put?: never
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}/confirm': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Confirm */
    post: operations['confirm_v1_visits__doc_id__confirm_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}/day': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /**
     * Day
     * @description The day of a visit is the recording's own, so the paper is filed again under it.
     */
    put: operations['day_v1_visits__doc_id__day_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}/hear-again': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Hear Again */
    post: operations['hear_again_v1_visits__doc_id__hear_again_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}/lines': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    put?: never
    /** Add Line */
    post: operations['add_line_v1_visits__doc_id__lines_post']
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}/lines/{key}': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /** Answer */
    put: operations['answer_v1_visits__doc_id__lines__key__put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
  '/v1/visits/{doc_id}/prescription': {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    get?: never
    /** Prescription */
    put: operations['prescription_v1_visits__doc_id__prescription_put']
    post?: never
    delete?: never
    options?: never
    head?: never
    patch?: never
    trace?: never
  }
}
export type webhooks = Record<string, never>
export interface components {
  schemas: {
    /** ActivityDayOut */
    ActivityDayOut: {
      /** Day */
      day: string
      /** Events */
      events: number
      /** Filed */
      filed: number
      /** Needs You */
      needs_you: number
      /** Papers */
      papers: number
      /** Problems */
      problems: number
    }
    /** ActivityDaysOut */
    ActivityDaysOut: {
      /** Days */
      days: components['schemas']['ActivityDayOut'][]
      /** More */
      more: boolean
    }
    /** ActivityOut */
    ActivityOut: {
      /** Actions */
      actions: string[]
      /** By Device */
      by_device?: string | null
      /** By Name */
      by_name?: string | null
      /** Detail */
      detail: string
      /** Document Id */
      document_id?: string | null
      /** File */
      file: string | null
      /** Id */
      id: number
      /** Item Id */
      item_id: number | null
      /** Outcome */
      outcome: string
      /** Step */
      step: string
      /**
       * Time
       * Format: date-time
       */
      time: string
      /**
       * Undone Later
       * @default false
       */
      undone_later: boolean
    }
    /** AnswerIn */
    AnswerIn: {
      /**
       * Confirm
       * @default false
       */
      confirm: boolean
      /** Field */
      field?: string | null
      /**
       * Kind
       * @enum {string}
       */
      kind: 'person' | 'type' | 'field' | 'copy' | 'unlock' | 'retry' | 'discard'
      /**
       * Value
       * @default
       */
      value: string
    }
    /** AnswerManyIn */
    AnswerManyIn: {
      /** Item Ids */
      item_ids: number[]
      /** Value */
      value: string
    }
    /** AnswerOut */
    AnswerOut: {
      /** Document Id */
      document_id: string
      /** Field */
      field: string
      /** Lines */
      lines: components['schemas']['LineRefOut'][]
      /** Masked */
      masked: boolean
      /** Note */
      note?: string | null
      /** Page */
      page: number
      /** Text */
      text: string
      value: components['schemas']['JsonValue']
    }
    /**
     * Area
     * @description A folder group in the vault. The values are stored in the database.
     * @enum {string}
     */
    Area:
      | 'insurance'
      | 'purchases'
      | 'identity'
      | 'vehicle'
      | 'work'
      | 'education'
      | 'tax'
      | 'cards'
      | 'medical'
      | 'property'
      | 'rent'
      | 'utilities'
    /**
     * CalendarLinkCreatedOut
     * @description Returned once when a calendar link is created.
     */
    CalendarLinkCreatedOut: {
      link: components['schemas']['CalendarLinkOut']
      /** Url */
      url: string
    }
    /** CalendarLinkIn */
    CalendarLinkIn: {
      /**
       * Kind
       * @enum {string}
       */
      kind: 'feed' | 'alarm-test'
    }
    /**
     * CalendarLinkOut
     * @description A calendar link on a device. Never holds the raw address or token.
     */
    CalendarLinkOut: {
      /**
       * Created At
       * Format: date-time
       */
      created_at: string
      /** Expires At */
      expires_at?: string | null
      /**
       * Kind
       * @enum {string}
       */
      kind: 'feed' | 'alarm-test'
      /** Rings At */
      rings_at?: string | null
      /** Token Hash */
      token_hash: string
    }
    /** CardOut */
    CardOut: {
      /** Document Id */
      document_id?: string | null
      /** Item Id */
      item_id?: number | null
      /** Status */
      status: string
    }
    /** ChangeIn */
    ChangeIn: {
      /**
       * Password
       * @default
       */
      password: string
    }
    /** ChecklistIO */
    ChecklistIO: {
      /** Checklist */
      checklist: {
        [key: string]: string[]
      }
    }
    /** ChecklistOut */
    ChecklistOut: {
      /** Checklist */
      checklist: {
        [key: string]: string[]
      }
    }
    /** ChoiceOut */
    ChoiceOut: {
      /** Label */
      label: string
      value: components['schemas']['JsonValue']
    }
    /** ClipOut */
    ClipOut: {
      /** End */
      end: number
      /** Heard */
      heard: boolean
      /** Main */
      main: boolean
      /** Number */
      number: number
      /** Start */
      start: number
      /** Words */
      words: string
    }
    /** ComingUpOut */
    ComingUpOut: {
      /** Count Due Now */
      count_due_now: number
      /** Handled Documents */
      handled_documents: string[]
      /** Reminders */
      reminders: components['schemas']['ReminderOut'][]
    }
    /**
     * DateRange
     * @description Both ends inclusive; a missing end is open.
     */
    DateRange: {
      /** End */
      end?: string | null
      /** Start */
      start?: string | null
    }
    /**
     * DeviceOut
     * @description A device as the list shows it. The tailnet login is never part of it.
     */
    DeviceOut: {
      /**
       * Calendar Links
       * @default []
       */
      calendar_links: components['schemas']['CalendarLinkOut'][]
      /** Id */
      id: string
      /**
       * Last Used
       * Format: date-time
       */
      last_used: string
      /** Name */
      name: string
      /** Person */
      person?: string | null
      /**
       * Platform
       * @enum {string}
       */
      platform: 'android' | 'iphone' | 'mac' | 'other'
      /**
       * Reveals
       * @default []
       */
      reveals: components['schemas']['RevealOut'][]
      /** This Device */
      this_device: boolean
    }
    /**
     * DocType
     * @enum {string}
     */
    DocType:
      | 'life_policy'
      | 'health_policy'
      | 'vehicle_policy'
      | 'home_policy'
      | 'travel_policy'
      | 'gadget_policy'
      | 'accident_policy'
      | 'tax_invoice'
      | 'warranty_card'
      | 'extended_warranty'
      | 'amc'
      | 'appliance_service_record'
      | 'aadhaar'
      | 'pan'
      | 'passport'
      | 'voter_id'
      | 'driving_licence'
      | 'birth_certificate'
      | 'marriage_certificate'
      | 'sale_deed'
      | 'rent_agreement'
      | 'khata'
      | 'property_tax_receipt'
      | 'encumbrance_certificate'
      | 'utility_bill'
      | 'registration_certificate'
      | 'puc_certificate'
      | 'fastag'
      | 'vehicle_service_record'
      | 'payslip'
      | 'offer_letter'
      | 'appointment_letter'
      | 'appraisal_letter'
      | 'relieving_letter'
      | 'experience_letter'
      | 'certificate'
      | 'marksheet'
      | 'degree'
      | 'form_16'
      | 'itr_acknowledgement'
      | 'tax_proof'
      | 'card_front'
      | 'card_statement'
      | 'card_welcome_letter'
      | 'prescription'
      | 'lab_report'
      | 'scan_photo'
      | 'scan_report'
      | 'discharge_summary'
      | 'hospital_bill'
      | 'visit_recording'
      | 'other'
    /** DocumentOut */
    DocumentOut: {
      /** Area */
      area: string
      /** Changing To */
      changing_to?: string | null
      /**
       * Created At
       * Format: date-time
       */
      created_at: string
      /** Date Source */
      date_source: string
      /** Description */
      description: string
      /**
       * Doc Date
       * Format: date
       */
      doc_date: string
      /** Doc Type */
      doc_type: string
      /** Drive Path */
      drive_path: string
      /** Field Kinds */
      field_kinds: {
        [key: string]: string
      }
      /** Field Lines */
      field_lines: {
        [key: string]: components['schemas']['FieldLine']
      }
      /** Fields */
      fields: {
        [key: string]: unknown
      }
      /**
       * Has Secret
       * @default false
       */
      has_secret: boolean
      /** Id */
      id: string
      /** Issues */
      issues: {
        [key: string]: unknown
      }
      /** Item Id */
      item_id: number
      /** Locked */
      locked?: string | null
      /** Owner */
      owner: string
      /** Page Count */
      page_count: number
      /** People */
      people: string[]
      /** Rel Path */
      rel_path: string
    }
    /**
     * EarlierLinkOut
     * @description An active calendar link whose device session has ended by expiry.
     */
    EarlierLinkOut: {
      /**
       * Created At
       * Format: date-time
       */
      created_at: string
      /** Device Name */
      device_name: string
      /** Expires At */
      expires_at?: string | null
      /**
       * Kind
       * @enum {string}
       */
      kind: 'feed' | 'alarm-test'
      /** Rings At */
      rings_at?: string | null
      /** Token Hash */
      token_hash: string
    }
    /** FieldLine */
    FieldLine: {
      /** Lines */
      lines: number[]
      /** Page */
      page: number
    }
    /** GapOut */
    GapOut: {
      /** End */
      end: number
      /**
       * Kind
       * @enum {string}
       */
      kind: 'nobody' | 'nothing_written'
      /** Start */
      start: number
    }
    /**
     * GoogleCalendarOut
     * @description Never the script's address or its secret, and `problem` is one of a fixed set of words.
     */
    GoogleCalendarOut: {
      /** Last Ok */
      last_ok: string | null
      /** Problem */
      problem: string | null
      /**
       * State
       * @enum {string}
       */
      state: 'off' | 'waiting' | 'ok' | 'failed'
    }
    /** HTTPValidationError */
    HTTPValidationError: {
      /** Detail */
      detail?: components['schemas']['ValidationError'][]
    }
    /** Health */
    Health: {
      /** Reader */
      reader: string
      /** Status */
      status: string
      /** Version */
      version: string
    }
    /** HeardAgainOut */
    HeardAgainOut: {
      /** Cleared Answers */
      cleared_answers: number
      /** Confirmed At */
      confirmed_at: string | null
      /** Confirmed By */
      confirmed_by: string | null
      /**
       * Day
       * Format: date
       */
      day: string
      /** Day Known */
      day_known: boolean
      /** Failed */
      failed: string[]
      /** Gaps */
      gaps: components['schemas']['GapOut'][]
      /** Id */
      id: string
      /** Left */
      left: number
      /** Lines */
      lines: components['schemas']['VisitLineOut'][]
      /** Lines Heard */
      lines_heard: number
      /** Lines Said */
      lines_said: number
      /** Locked */
      locked: string | null
      /** Mostly Unheard */
      mostly_unheard: boolean
      /** Mostly Unheard Words */
      mostly_unheard_words: string | null
      /** No Prescription */
      no_prescription: boolean
      /** Noisy */
      noisy: boolean
      /** Nowhere */
      nowhere: string[]
      /** Others */
      others: components['schemas']['VisitPaperOut'][]
      /** Person */
      person: string
      /** Person Name */
      person_name: string
      prescription: components['schemas']['VisitPaperOut'] | null
      /** Seen */
      seen: string
      /** Settled */
      settled: components['schemas']['VisitSettledOut'][]
      /**
       * State
       * @enum {string}
       */
      state: 'waiting' | 'hearing' | 'drafting' | 'to_check' | 'confirmed' | 'no_visit' | 'failed'
      /** Trouble */
      trouble: string | null
    }
    /** ItemOut */
    ItemOut: {
      /** Id */
      id: number
      /** State */
      state: string
    }
    JsonValue: unknown
    /** KeyDetailOut */
    KeyDetailOut: {
      /** Identifier */
      identifier: boolean
      /** Label */
      label: string
      /** Value */
      value: string
    }
    /**
     * LeadIn
     * @description One lead time: a number of days before the due date, or of months.
     */
    LeadIn: {
      /** Days */
      days?: number | null
      /** Months */
      months?: number | null
    }
    /** LineAnswerIn */
    LineAnswerIn: {
      /** At */
      at?: number[] | null
      /** Choice */
      choice: string | null
      /** Dose */
      dose?: string | null
      /** Shown */
      shown?: string | null
      /** Text */
      text?: string | null
    }
    /** LineOut */
    LineOut: {
      /** Bbox */
      bbox: [number, number, number, number]
      /** Idx */
      idx: number
      /** Text */
      text: string
    }
    /** LineRefOut */
    LineRefOut: {
      /** Bbox */
      bbox: [number, number, number, number]
      /** Idx */
      idx: number
      /** Page */
      page: number
    }
    /** ListIn */
    ListIn: {
      change?: components['schemas']['PartChange'] | null
      query: components['schemas']['QueryIn']
    }
    /** ListOut */
    ListOut: {
      query: components['schemas']['Query']
      /** Rows */
      rows: components['schemas']['RowOut'][]
      sentence: components['schemas']['SentenceOut']
    }
    /** MasterPasswordIn */
    MasterPasswordIn: {
      /** Master Password */
      master_password: string
    }
    /** MoveIn */
    MoveIn: {
      doc_type: components['schemas']['DocType']
      /** Fields */
      fields?: {
        [key: string]: string
      }
      /** Owner */
      owner: string
    }
    /** MovePapersIn */
    MovePapersIn: {
      /**
       * Password
       * @default
       */
      password: string
      /** To */
      to: string
    }
    /** MovedOut */
    MovedOut: {
      doc_type: components['schemas']['DocType']
      /** Id */
      id: string
      /** Owner */
      owner: string
      /** Rel Path */
      rel_path: string
    }
    /** MovingOut */
    MovingOut: {
      /** Moving */
      moving: number
    }
    /** NeedsALookOut */
    NeedsALookOut: {
      /** File */
      file: string | null
      /** Id */
      id: number
      /** Locked */
      locked?: string | null
      /** Name */
      name: string
      /** Paper */
      paper: string | null
      question: components['schemas']['QuestionOut']
      /** Reasons */
      reasons: string[]
      /** Recording */
      recording: boolean
      /**
       * Since
       * Format: date-time
       */
      since: string
    }
    /** NoAnswerOut */
    NoAnswerOut: {
      /** Closest */
      closest: string[]
      /**
       * Reason
       * @enum {string}
       */
      reason:
        | 'no_documents'
        | 'unknown_person'
        | 'weak_match'
        | 'no_field'
        | 'not_on_page'
        | 'newest_unsure'
    }
    /** NotesIn */
    NotesIn: {
      /** Login */
      login: string
      /** Paper */
      paper: string
    }
    /** NotesOut */
    NotesOut: {
      /** Login */
      login: string
      /** Paper */
      paper: string
    }
    /**
     * OpenVisitOut
     * @description A visit that nobody has confirmed, for the lists that say it waits.
     */
    OpenVisitOut: {
      /**
       * Day
       * Format: date
       */
      day: string
      /** Id */
      id: string
      /** Locked */
      locked: string | null
      /** Person */
      person: string
      /** Person Name */
      person_name: string
      /**
       * State
       * @enum {string}
       */
      state: 'waiting' | 'hearing' | 'drafting' | 'to_check' | 'confirmed' | 'no_visit' | 'failed'
      /** Trouble */
      trouble: string | null
    }
    /** OptionOut */
    OptionOut: {
      /** Label */
      label: string
      /** Value */
      value: string
    }
    /** PageLinesOut */
    PageLinesOut: {
      /** Lines */
      lines: components['schemas']['LineOut'][]
      /** Page */
      page: number
    }
    /** PaperOut */
    PaperOut: {
      /**
       * Client Id
       * Format: uuid
       */
      client_id: string
      /** Document Id */
      document_id?: string | null
      /** Item Id */
      item_id: number
      /** Reason */
      reason?: string | null
      /**
       * State
       * @enum {string}
       */
      state: 'reading' | 'filed' | 'needs-answer' | 'waiting-secrets' | 'not-read'
      /** Title */
      title: string
      /** Where */
      where?: string | null
    }
    /** PartChange */
    PartChange: {
      /** Slot */
      slot: string
      value?: components['schemas']['JsonValue']
    }
    /** PartOut */
    PartOut: {
      /** Options */
      options: components['schemas']['ChoiceOut'][]
      /** Slot */
      slot: string
      /** Text */
      text: string
      value: components['schemas']['JsonValue']
    }
    /** PersonChangeIn */
    PersonChangeIn: {
      /** Aliases */
      aliases: string[]
      /** Name */
      name: string
      /**
       * Password
       * @default
       */
      password: string
      seen?: components['schemas']['SeenIn'] | null
    }
    /** PersonIn */
    PersonIn: {
      /** Aliases */
      aliases: string[]
      /** Name */
      name: string
      /**
       * Password
       * @default
       */
      password: string
    }
    /** PersonOfIn */
    PersonOfIn: {
      /** Person */
      person: string
    }
    /** PersonOut */
    PersonOut: {
      /** Aliases */
      aliases: string[]
      /** Id */
      id: string
      /** Moving */
      moving: number
      /** Name */
      name: string
      /** Papers */
      papers: number
    }
    /**
     * PlaceOut
     * @description One printed row on a page of the prescription, as `bbox` of the page lines counts it.
     */
    PlaceOut: {
      /** Bottom */
      bottom: number
      /** Left */
      left: number
      /** Page */
      page: number
      /** Right */
      right: number
      /** Top */
      top: number
    }
    /** PrintedMedicineOut */
    PrintedMedicineOut: {
      /** Dose */
      dose: string | null
      /** Duration */
      duration: string | null
      /** Name */
      name: string | null
      place: components['schemas']['PlaceOut'] | null
      /** Timing */
      timing: string | null
    }
    /** ProgressOut */
    ProgressOut: {
      /** Asked In Batch */
      asked_in_batch: number
      /** Batch Started At */
      batch_started_at: string | null
      /** Current */
      current: string | null
      /** Done In Batch */
      done_in_batch: number
      /** Step */
      step: string | null
      /** Total In Batch */
      total_in_batch: number
      /** Waiting */
      waiting: number
    }
    /** PushKeyOut */
    PushKeyOut: {
      /** Key */
      key: string
    }
    /** PushKeysIn */
    PushKeysIn: {
      /** Auth */
      auth: string
      /** P256Dh */
      p256dh: string
    }
    /** PushSubscriptionIn */
    PushSubscriptionIn: {
      /** Endpoint */
      endpoint: string
      keys: components['schemas']['PushKeysIn']
    }
    /**
     * Query
     * @description A reading with people and dates worked out by code. Also the list route's body.
     *
     *     `backstop_conflicts` is for the eval only: it is left out of every serialised form, so the
     *     API and the app never show it.
     */
    Query: {
      /**
       * Areas
       * @default []
       */
      areas: components['schemas']['Area'][]
      /** Field */
      field?: string | null
      /**
       * Intent
       * @enum {string}
       */
      intent: 'lookup' | 'list' | 'find'
      /**
       * Newest
       * @default false
       */
      newest: boolean
      /**
       * People
       * @default []
       */
      people: string[]
      /** Place */
      place?: string | null
      range?: components['schemas']['DateRange'] | null
      /** Role */
      role?: ('expiry' | 'renewal' | 'due' | 'purchase' | 'issue' | 'document') | null
      /**
       * Types
       * @default []
       */
      types: components['schemas']['DocType'][]
      /**
       * Unread
       * @default []
       */
      unread: string[]
      /**
       * Words
       * @default
       */
      words: string
    }
    /**
     * QueryIn
     * @description A query as the screen sends it back: the same shape the search returned.
     */
    QueryIn: {
      /**
       * Areas
       * @default []
       */
      areas: components['schemas']['Area'][]
      /** Field */
      field?: string | null
      /**
       * Intent
       * @enum {string}
       */
      intent: 'lookup' | 'list' | 'find'
      /**
       * Newest
       * @default false
       */
      newest: boolean
      /**
       * People
       * @default []
       */
      people: string[]
      /** Place */
      place?: string | null
      range?: components['schemas']['DateRange'] | null
      /** Role */
      role?: ('expiry' | 'renewal' | 'due' | 'purchase' | 'issue' | 'document') | null
      /**
       * Types
       * @default []
       */
      types: components['schemas']['DocType'][]
      /**
       * Unread
       * @default []
       */
      unread: string[]
      /**
       * Words
       * @default
       */
      words: string
    }
    /** QuestionOut */
    QuestionOut: {
      /** Answer Kind */
      answer_kind: string
      /** Field */
      field?: string | null
      /** Options */
      options: components['schemas']['OptionOut'][]
      /** Reason */
      reason: string
      /** Short */
      short: string
      /** Text */
      text: string
    }
    /** RemindMeIn */
    RemindMeIn: {
      /** Document Id */
      document_id: string
      /**
       * Due
       * Format: date
       */
      due: string
    }
    /**
     * RemindMeOut
     * @description What Remind me answers: the reminder, its id for Undo, and whether this call made it. A
     *     second ask for the same document and date answers the first one with created false.
     */
    RemindMeOut: {
      /** Calendar Link */
      calendar_link: string | null
      /** Created */
      created: boolean
      /** Custom */
      custom: boolean
      /** Document Id */
      document_id: string
      /**
       * Due
       * Format: date
       */
      due: string
      /**
       * Fire
       * Format: date
       */
      fire: string
      /** Id */
      id: number
      /** Key */
      key: string
      /** Locked */
      locked?: string | null
      /** Part */
      part: string | null
      /** Person Ids */
      person_ids: string[]
      /** Rule */
      rule: string
      /** Title */
      title: string
    }
    /** ReminderOut */
    ReminderOut: {
      /** Calendar Link */
      calendar_link: string | null
      /** Custom */
      custom: boolean
      /** Document Id */
      document_id: string
      /**
       * Due
       * Format: date
       */
      due: string
      /**
       * Fire
       * Format: date
       */
      fire: string
      /** Key */
      key: string
      /** Locked */
      locked?: string | null
      /** Part */
      part: string | null
      /** Person Ids */
      person_ids: string[]
      /** Rule */
      rule: string
      /** Title */
      title: string
    }
    /** ReminderSettingsIn */
    ReminderSettingsIn: {
      /** Horizon Days */
      horizon_days: number
      /** Leads */
      leads: {
        [key: string]: components['schemas']['LeadIn'][]
      }
    }
    /** ReminderSettingsOut */
    ReminderSettingsOut: {
      /** Horizon Days */
      horizon_days: number
      /** Leads */
      leads: {
        [key: string]: components['schemas']['LeadIn'][]
      }
      /** Locked */
      locked?: string | null
    }
    /** RemoveIn */
    RemoveIn: {
      /**
       * Confirm
       * @default false
       */
      confirm: boolean
    }
    /** RenameIn */
    RenameIn: {
      /** Name */
      name: string
    }
    /** RetypeIn */
    RetypeIn: {
      doc_type: components['schemas']['DocType']
      /** Password */
      password?: string | null
    }
    /** RetypeOut */
    RetypeOut: {
      doc_type: components['schemas']['DocType']
      /** Field Kinds */
      field_kinds: {
        [key: string]: string
      }
      /** Fields */
      fields: {
        [key: string]: components['schemas']['JsonValue']
      }
      /** Needs */
      needs: string[]
      /** Owner */
      owner: string | null
      /** Problem */
      problem: string | null
      /**
       * State
       * @enum {string}
       */
      state: 'reading' | 'ready' | 'locked' | 'failed'
      /** Waiting */
      waiting: number
    }
    /** RevealOut */
    RevealOut: {
      /**
       * At
       * Format: date-time
       */
      at: string
      /** Document Id */
      document_id: string
      /** Title */
      title: string
    }
    /** RowOut */
    RowOut: {
      /** Area */
      area: string
      /** Date */
      date: string | null
      /**
       * Doc Date
       * Format: date
       */
      doc_date: string
      /** Doc Type */
      doc_type: string
      /** Document Id */
      document_id: string
      /** Drive Path */
      drive_path: string
      /** Field Kinds */
      field_kinds: {
        [key: string]: string
      }
      /** Key Fields */
      key_fields: {
        [key: string]: components['schemas']['JsonValue']
      }
      /** Lines */
      lines: components['schemas']['LineRefOut'][]
      /** Locked */
      locked?: string | null
      /** Owner */
      owner: string
      /** People */
      people: string[]
      /** Rel Path */
      rel_path: string
      /** Score */
      score: number
    }
    /** SaidMedicineOut */
    SaidMedicineOut: {
      /**
       * Change
       * @enum {string}
       */
      change: 'new' | 'continued' | 'stopped' | 'mentioned'
      /** Doses */
      doses: string[]
      /** Duration */
      duration: string | null
      /** Name */
      name: string
      /** Timing */
      timing: string | null
    }
    /** SearchIn */
    SearchIn: {
      change?: components['schemas']['PartChange'] | null
      /**
       * Full
       * @default false
       */
      full: boolean
      /** Prompt */
      prompt: string
      query?: components['schemas']['QueryIn'] | null
    }
    /** SearchOut */
    SearchOut: {
      answer?: components['schemas']['AnswerOut'] | null
      no_answer?: components['schemas']['NoAnswerOut'] | null
      query?: components['schemas']['Query'] | null
      /**
       * Reading
       * @enum {string}
       */
      reading: 'on' | 'off'
      /** Rows */
      rows: components['schemas']['RowOut'][]
      sentence?: components['schemas']['SentenceOut'] | null
      /**
       * Vectors
       * @enum {string}
       */
      vectors: 'on' | 'off' | 'stale'
    }
    /**
     * SecretOut
     * @description Returned only by `POST /v1/documents/{doc_id}/secret` with `Cache-Control: no-store`.
     */
    SecretOut: {
      /** Cvv */
      cvv?: string | null
      /** Expiry */
      expiry: string
      /** Number */
      number: string
    }
    /** SecretsStatusOut */
    SecretsStatusOut: {
      /** Exists */
      exists: boolean
      /** Unlocked */
      unlocked: boolean
    }
    /** SeenIn */
    SeenIn: {
      /** Aliases */
      aliases: string[]
      /** Name */
      name: string
    }
    /** SentenceOut */
    SentenceOut: {
      /** Parts */
      parts: components['schemas']['PartOut'][]
      /** Text */
      text: string
    }
    /** ServeCheckOut */
    ServeCheckOut: {
      /**
       * State
       * @enum {string}
       */
      state: 'ok' | 'missing' | 'no-tailscale'
    }
    /** SessionOut */
    SessionOut: {
      device: components['schemas']['DeviceOut']
      /**
       * Kind
       * @enum {string}
       */
      kind: 'mac' | 'tailnet'
    }
    /** SessionStatusOut */
    SessionStatusOut: {
      device: components['schemas']['DeviceOut'] | null
      /**
       * Kind
       * @enum {string}
       */
      kind: 'mac' | 'tailnet'
      /** Password Set */
      password_set: boolean
    }
    /** SignInIn */
    SignInIn: {
      /** Password */
      password: string
    }
    /** SnoozeIn */
    SnoozeIn: {
      /**
       * Until
       * Format: date
       */
      until: string
    }
    /** SummaryGroupOut */
    SummaryGroupOut: {
      /** Area */
      area: string
      /** Rows */
      rows: components['schemas']['SummaryRowOut'][]
    }
    /** SummaryOut */
    SummaryOut: {
      /** Attention */
      attention: components['schemas']['SummaryRowOut'][]
      /**
       * Generated
       * Format: date
       */
      generated: string
      /** Groups */
      groups: components['schemas']['SummaryGroupOut'][]
      /** Locked */
      locked?: string | null
      /** Name */
      name: string
      /** Pdf Exists */
      pdf_exists: boolean
      /** Pdf Path */
      pdf_path: string
      /** Person Id */
      person_id: string
      /** Window Days */
      window_days: number
    }
    /** SummaryRowOut */
    SummaryRowOut: {
      /** Area */
      area: string
      /** Date Missing */
      date_missing: boolean
      /** Doc Type */
      doc_type: string
      /** Document Id */
      document_id: string | null
      /** Due */
      due: string | null
      /** Key Details */
      key_details: components['schemas']['KeyDetailOut'][]
      /** Login */
      login: string
      /** Paper */
      paper: string
      /** Reason */
      reason: string | null
      /** Rel Path */
      rel_path: string | null
      /**
       * Status
       * @enum {string}
       */
      status: 'on file' | 'running out' | 'expired' | 'renewed' | 'missing'
      /** Type Label */
      type_label: string
    }
    /** SummarySettingsIO */
    SummarySettingsIO: {
      /** Window Days */
      window_days: number
    }
    /** UnlockIn */
    UnlockIn: {
      /** Master Password */
      master_password?: string | null
      /** Password */
      password: string
      /**
       * Save
       * @default false
       */
      save: boolean
    }
    /** ValidationError */
    ValidationError: {
      /** Context */
      ctx?: Record<string, never>
      /** Input */
      input?: unknown
      /** Location */
      loc: (string | number)[]
      /** Message */
      msg: string
      /** Error Type */
      type: string
    }
    /**
     * VisitAddIn
     * @description A medicine that is on no line.
     */
    VisitAddIn: {
      /**
       * Choice
       * @enum {string}
       */
      choice: 'typed' | 'stopped'
      /** Dose */
      dose?: string | null
      /** Once */
      once?: string | null
      /** Text */
      text: string
    }
    /** VisitAnswerOut */
    VisitAnswerOut: {
      /**
       * Choice
       * @enum {string}
       */
      choice:
        | 'paper'
        | 'heard'
        | 'stopped'
        | 'mentioned'
        | 'typed'
        | 'not_medicine'
        | 'ask'
        | 'keep'
        | 'drop'
        | 'nothing'
        | 'not_heard'
      /** Dose */
      dose: string | null
      /** Mark */
      mark: string | null
      /** Text */
      text: string | null
    }
    /** VisitBeforeOut */
    VisitBeforeOut: {
      /**
       * Choice
       * @enum {string}
       */
      choice:
        | 'paper'
        | 'heard'
        | 'stopped'
        | 'mentioned'
        | 'typed'
        | 'not_medicine'
        | 'ask'
        | 'keep'
        | 'drop'
        | 'nothing'
        | 'not_heard'
      /** Dose */
      dose: string | null
      /** Mark */
      mark: string | null
      /** Name */
      name: string | null
      /** Text */
      text: string | null
    }
    /** VisitChoiceOut */
    VisitChoiceOut: {
      /**
       * Choice
       * @enum {string}
       */
      choice:
        | 'paper'
        | 'heard'
        | 'stopped'
        | 'mentioned'
        | 'typed'
        | 'not_medicine'
        | 'ask'
        | 'keep'
        | 'drop'
        | 'nothing'
        | 'not_heard'
      /** Dose */
      dose: string | null
      /** Name */
      name: string | null
    }
    /** VisitConfirmIn */
    VisitConfirmIn: {
      /** Seen */
      seen: string
    }
    /** VisitDayIn */
    VisitDayIn: {
      /**
       * Day
       * Format: date
       */
      day: string
    }
    /** VisitLineOut */
    VisitLineOut: {
      /** About */
      about: string | null
      answer: components['schemas']['VisitAnswerOut'] | null
      before: components['schemas']['VisitBeforeOut'] | null
      /** Beside */
      beside: string | null
      /** Choices */
      choices: components['schemas']['VisitChoiceOut'][]
      /** Clips */
      clips: components['schemas']['ClipOut'][]
      /** Day */
      day: string | null
      heard: components['schemas']['SaidMedicineOut'] | null
      /** Key */
      key: string
      /** Needs */
      needs: boolean
      /** Once */
      once: string | null
      /** Other Names */
      other_names: string[]
      paper: components['schemas']['PrintedMedicineOut'] | null
      /**
       * Part
       * @enum {string}
       */
      part:
        | 'medicine'
        | 'added'
        | 'missing'
        | 'unplaced'
        | 'doubted'
        | 'test'
        | 'next_visit'
        | 'reason'
        | 'finding'
        | 'last'
      /** State */
      state: ('same' | 'close' | 'only_heard' | 'only_paper' | 'no_paper') | null
      /** Why */
      why: (
        | 'not_all_read'
        | 'no_paper'
        | 'not_on_paper'
        | 'not_listed'
        | 'no_name'
        | 'name'
        | 'no_dose'
        | 'doses'
        | 'strength'
        | 'doubt'
        | 'change'
        | 'other_line'
        | 'unplaced'
        | 'another_day'
        | 'other_name'
      )[]
      /** Words */
      words: string | null
    }
    /** VisitOut */
    VisitOut: {
      /** Confirmed At */
      confirmed_at: string | null
      /** Confirmed By */
      confirmed_by: string | null
      /**
       * Day
       * Format: date
       */
      day: string
      /** Day Known */
      day_known: boolean
      /** Failed */
      failed: string[]
      /** Gaps */
      gaps: components['schemas']['GapOut'][]
      /** Id */
      id: string
      /** Left */
      left: number
      /** Lines */
      lines: components['schemas']['VisitLineOut'][]
      /** Lines Heard */
      lines_heard: number
      /** Lines Said */
      lines_said: number
      /** Locked */
      locked: string | null
      /** Mostly Unheard */
      mostly_unheard: boolean
      /** Mostly Unheard Words */
      mostly_unheard_words: string | null
      /** No Prescription */
      no_prescription: boolean
      /** Noisy */
      noisy: boolean
      /** Nowhere */
      nowhere: string[]
      /** Others */
      others: components['schemas']['VisitPaperOut'][]
      /** Person */
      person: string
      /** Person Name */
      person_name: string
      prescription: components['schemas']['VisitPaperOut'] | null
      /** Seen */
      seen: string
      /** Settled */
      settled: components['schemas']['VisitSettledOut'][]
      /**
       * State
       * @enum {string}
       */
      state: 'waiting' | 'hearing' | 'drafting' | 'to_check' | 'confirmed' | 'no_visit' | 'failed'
      /** Trouble */
      trouble: string | null
    }
    /**
     * VisitPaperOut
     * @description A prescription of the person, in use or one that could be meant.
     */
    VisitPaperOut: {
      /**
       * Day
       * Format: date
       */
      day: string
      /** Day Printed */
      day_printed: boolean
      /** Description */
      description: string
      /** Id */
      id: string
    }
    /** VisitPrescriptionIn */
    VisitPrescriptionIn: {
      /** Doc Id */
      doc_id: string | null
      /**
       * None Of These
       * @default false
       */
      none_of_these: boolean
    }
    /**
     * VisitSettledOut
     * @description A line of a confirmed visit, as it stood when it was confirmed.
     */
    VisitSettledOut: {
      /** About */
      about: string | null
      /** By Person */
      by_person: boolean
      /**
       * Choice
       * @enum {string}
       */
      choice:
        | 'paper'
        | 'heard'
        | 'stopped'
        | 'mentioned'
        | 'typed'
        | 'not_medicine'
        | 'ask'
        | 'keep'
        | 'drop'
        | 'nothing'
        | 'not_heard'
      /** Clips */
      clips: components['schemas']['ClipOut'][]
      /** Day */
      day: string | null
      /** Dose */
      dose: string | null
      /** Duration */
      duration: string | null
      heard: components['schemas']['SaidMedicineOut'] | null
      /** Name */
      name: string | null
      /** Order */
      order: number | null
      paper: components['schemas']['PrintedMedicineOut'] | null
      /**
       * Part
       * @enum {string}
       */
      part:
        | 'medicine'
        | 'added'
        | 'missing'
        | 'unplaced'
        | 'doubted'
        | 'test'
        | 'next_visit'
        | 'reason'
        | 'finding'
        | 'last'
      /** Timing */
      timing: string | null
      /** Why */
      why: (
        | 'not_all_read'
        | 'no_paper'
        | 'not_on_paper'
        | 'not_listed'
        | 'no_name'
        | 'name'
        | 'no_dose'
        | 'doses'
        | 'strength'
        | 'doubt'
        | 'change'
        | 'other_line'
        | 'unplaced'
        | 'another_day'
        | 'other_name'
      )[]
      /** Words */
      words: string | null
    }
  }
  responses: never
  parameters: never
  requestBodies: never
  headers: never
  pathItems: never
}
export type $defs = Record<string, never>
export interface operations {
  calendar_feed_cal__token__ics_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        token: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  calendar_feed_head_cal__token__ics_head: {
    parameters: {
      query?: never
      header?: never
      path: {
        token: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  healthz_healthz_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['Health']
        }
      }
    }
  }
  activity_v1_activity_get: {
    parameters: {
      query?: {
        limit?: number
        before?: number | null
        day?: string | null
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ActivityOut'][]
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  activity_days_v1_activity_days_get: {
    parameters: {
      query?: {
        limit?: number
        before?: string | null
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ActivityDaysOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  make_calendar_link_v1_calendar_links_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['CalendarLinkIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['CalendarLinkCreatedOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  earlier_calendar_links_v1_calendar_links_earlier_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['EarlierLinkOut'][]
        }
      }
    }
  }
  cancel_calendar_link_v1_calendar_links__token_hash__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        token_hash: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  upload_card_v1_cards_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['CardOut']
        }
      }
    }
  }
  coming_up_v1_coming_up_get: {
    parameters: {
      query?: {
        days?: number | null
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ComingUpOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  devices_v1_devices_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['DeviceOut'][]
        }
      }
    }
  }
  end_device_v1_devices__device_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        device_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  rename_v1_devices__device_id__patch: {
    parameters: {
      query?: never
      header?: never
      path: {
        device_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RenameIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['DeviceOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  whose_v1_devices__device_id__person_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        device_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PersonOfIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['DeviceOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  document_v1_documents__doc_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['DocumentOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  document_file_v1_documents__doc_id__file_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  move_v1_documents__doc_id__move_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MoveIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['MovedOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  notes_get_v1_documents__doc_id__notes_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['NotesOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  notes_put_v1_documents__doc_id__notes_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['NotesIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['NotesOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  document_page_v1_documents__doc_id__pages__page__png_get: {
    parameters: {
      query?: {
        width?: number
      }
      header?: never
      path: {
        doc_id: string
        page: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  document_lines_v1_documents__doc_id__pages__page__lines_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
        page: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PageLinesOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_document_v1_documents__doc_id__remove_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RemoveIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  proposal_v1_documents__doc_id__retype_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['RetypeOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  ask_v1_documents__doc_id__retype_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RetypeIn']
      }
    }
    responses: {
      /** @description Successful Response */
      202: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['RetypeOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  drop_v1_documents__doc_id__retype_delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  reveal_v1_documents__doc_id__reveal_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  reveal_card_secret_v1_documents__doc_id__secret_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MasterPasswordIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SecretOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  undo_document_v1_documents__doc_id__undo_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  emergency_sheet_v1_emergency_sheet_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
    }
  }
  google_calendar_v1_google_calendar_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['GoogleCalendarOut']
        }
      }
    }
  }
  progress_v1_inbox_progress_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ProgressOut']
        }
      }
    }
  }
  item_file_v1_items__item_id__file_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        item_id: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  item_page_v1_items__item_id__pages__page__png_get: {
    parameters: {
      query?: {
        width?: number
      }
      header?: never
      path: {
        item_id: number
        page: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  item_lines_v1_items__item_id__pages__page__lines_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        item_id: number
        page: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PageLinesOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  retry_v1_items__item_id__retry_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        item_id: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  needs_a_look_v1_needs_a_look_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['NeedsALookOut'][]
        }
      }
    }
  }
  answer_many_v1_needs_a_look_answer_many_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['AnswerManyIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut'][]
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  answer_v1_needs_a_look__item_id__answer_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        item_id: number
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['AnswerIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  undo_item_v1_needs_a_look__item_id__undo_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        item_id: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  unlock_v1_needs_a_look__item_id__unlock_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        item_id: number
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['UnlockIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ItemOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  paper_statuses_v1_papers_get: {
    parameters: {
      query?: {
        ids?: string
      }
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PaperOut'][]
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  upload_paper_v1_papers_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PaperOut']
        }
      }
    }
  }
  recent_papers_v1_papers_recent_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PaperOut'][]
        }
      }
    }
  }
  people_v1_people_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PersonOut'][]
        }
      }
    }
  }
  add_v1_people_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PersonIn']
      }
    }
    responses: {
      /** @description Successful Response */
      201: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PersonOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_v1_people__person_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        person_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ChangeIn']
      }
    }
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  change_v1_people__person_id__patch: {
    parameters: {
      query?: never
      header?: never
      path: {
        person_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PersonChangeIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PersonOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  move_papers_v1_people__person_id__move_papers_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        person_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MovePapersIn']
      }
    }
    responses: {
      /** @description Successful Response */
      202: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['MovingOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  what_we_have_v1_people__person_id__what_we_have_get: {
    parameters: {
      query?: never
      header?: never
      path: {
        person_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SummaryOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  reveal_what_we_have_v1_people__person_id__what_we_have_reveal_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        person_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  push_key_v1_push_key_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['PushKeyOut']
        }
      }
    }
  }
  put_push_subscription_v1_push_subscription_put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['PushSubscriptionIn']
      }
    }
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  delete_push_subscription_v1_push_subscription_delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
    }
  }
  remind_me_v1_reminders_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['RemindMeIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['RemindMeOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  remove_custom_v1_reminders_custom__reminder_id__delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        reminder_id: number
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  done_v1_reminders__key__done_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        key: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  snooze_v1_reminders__key__snooze_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        key: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SnoozeIn']
      }
    }
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  clear_state_v1_reminders__key__state_delete: {
    parameters: {
      query?: never
      header?: never
      path: {
        key: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  search_v1_search_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SearchIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SearchOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  search_list_v1_search_list_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ListIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ListOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  secrets_create_v1_secrets_create_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MasterPasswordIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': {
            [key: string]: string
          }
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  secrets_status_v1_secrets_status_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SecretsStatusOut']
        }
      }
    }
  }
  secrets_unlock_v1_secrets_unlock_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['MasterPasswordIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': unknown
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  serve_check_v1_serve_check_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ServeCheckOut']
        }
      }
    }
  }
  session_status_v1_session_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SessionStatusOut']
        }
      }
    }
  }
  sign_in_v1_session_post: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SignInIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SessionOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  sign_out_v1_session_delete: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      204: {
        headers: {
          [name: string]: unknown
        }
        content?: never
      }
    }
  }
  get_checklist_v1_settings_checklist_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ChecklistOut']
        }
      }
    }
  }
  put_checklist_v1_settings_checklist_put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ChecklistIO']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ChecklistOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  get_settings_v1_settings_reminders_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ReminderSettingsOut']
        }
      }
    }
  }
  put_settings_v1_settings_reminders_put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['ReminderSettingsIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['ReminderSettingsOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  get_summary_settings_v1_settings_summary_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SummarySettingsIO']
        }
      }
    }
  }
  put_summary_settings_v1_settings_summary_put: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['SummarySettingsIO']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['SummarySettingsIO']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  visit_list_v1_visits_get: {
    parameters: {
      query?: never
      header?: never
      path?: never
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['OpenVisitOut'][]
        }
      }
    }
  }
  visit_get_v1_visits__doc_id__get: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VisitOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  confirm_v1_visits__doc_id__confirm_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['VisitConfirmIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VisitOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  day_v1_visits__doc_id__day_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['VisitDayIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VisitOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  hear_again_v1_visits__doc_id__hear_again_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody?: never
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HeardAgainOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  add_line_v1_visits__doc_id__lines_post: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['VisitAddIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VisitOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  answer_v1_visits__doc_id__lines__key__put: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
        key: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['LineAnswerIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VisitOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
  prescription_v1_visits__doc_id__prescription_put: {
    parameters: {
      query?: never
      header?: never
      path: {
        doc_id: string
      }
      cookie?: never
    }
    requestBody: {
      content: {
        'application/json': components['schemas']['VisitPrescriptionIn']
      }
    }
    responses: {
      /** @description Successful Response */
      200: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['VisitOut']
        }
      }
      /** @description Validation Error */
      422: {
        headers: {
          [name: string]: unknown
        }
        content: {
          'application/json': components['schemas']['HTTPValidationError']
        }
      }
    }
  }
}
