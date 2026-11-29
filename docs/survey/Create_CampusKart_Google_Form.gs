/**
 * Paste into a new Google Apps Script project and run createCampusKartSurvey once.
 * The execution log gives the edit link for an unpublished Google Form.
 */
function createCampusKartSurvey() {
  const survey = {
  "title": "CampusKart BD | Student Shopping and Campus Pickup Survey",
  "description": "This short survey is for a BIB3214 E-Commerce project at UCSI University Bangladesh Branch Campus. It asks how university students in Dhaka buy study and daily essentials. It takes about 3–4 minutes. Taking part is voluntary. You may close the form at any time before submitting. The form does not ask for your name, student ID, email, or phone number. Please avoid including identifying details in your answer. Responses will be used for this course project and reported in summary form. Please respond only once.",
  "consentTitle": "Eligibility and consent",
  "consentOption": "I am at least 18 years old, currently study at a university in Dhaka, and voluntarily agree to participate.",
  "consentHelp": "If you do not meet these conditions or prefer not to participate, please close the form.",
  "confirmation": "Thank you. Your response has been recorded for the CampusKart BD course project.",
  "questions": [
    [
      "choice",
      "Which group best describes you?",
      [
        "UCSI University Bangladesh Branch Campus student",
        "Student at another university in Dhaka",
        "Prefer not to say"
      ]
    ],
    [
      "choice",
      "What is your current year or level of study?",
      [
        "Undergraduate Year 1",
        "Undergraduate Year 2",
        "Undergraduate Year 3",
        "Undergraduate Year 4 or above",
        "Postgraduate",
        "Prefer not to say"
      ]
    ],
    [
      "choice",
      "How often do you buy study or daily essentials such as stationery, books, technology accessories, or campus carry items?",
      [
        "At least weekly",
        "About monthly",
        "A few times per semester",
        "Less than once per semester",
        "Never"
      ]
    ],
    [
      "choice",
      "Where do you most often buy these items?",
      [
        "Shop on or near campus",
        "Other physical store",
        "Facebook or Instagram seller",
        "Online marketplace such as Daraz",
        "Online specialist retailer such as Rokomari",
        "Other",
        "I do not buy these items"
      ]
    ],
    [
      "choice",
      "Which category do you most often buy for university use?",
      [
        "Stationery and study supplies",
        "Books or course materials",
        "Technology accessories",
        "Bags, bottles, or other everyday carry items",
        "Dormitory or daily essentials",
        "Other",
        "I do not buy these items"
      ]
    ],
    [
      "choice",
      "What device do you mainly use to shop online?",
      [
        "Smartphone",
        "Laptop or desktop",
        "Tablet",
        "Other",
        "I do not shop online"
      ]
    ],
    [
      "choice",
      "If you ordered a university essential online, which payment method would you prefer?",
      [
        "bKash",
        "Nagad",
        "Debit or credit card",
        "Cash on delivery or at pickup",
        "Other",
        "No preference or unsure"
      ]
    ],
    [
      "scale",
      "How much does a delivery fee affect your decision to place a small online order?",
      [
        "Not at all",
        "Very much"
      ]
    ],
    [
      "choice",
      "If both were available for a small order, how likely would you be to choose free pickup from your campus over paid home delivery?",
      [
        "Very unlikely",
        "Somewhat unlikely",
        "Neither likely nor unlikely",
        "Somewhat likely",
        "Very likely",
        "Unsure"
      ]
    ],
    [
      "choice",
      "What is your main concern when buying these items online?",
      [
        "Product quality",
        "Authenticity or misleading descriptions",
        "Returns or refunds",
        "Payment safety",
        "Late delivery",
        "Other",
        "No main concern"
      ]
    ],
    [
      "choice",
      "What matters most when you choose among similar items?",
      [
        "Total price including delivery",
        "Reviews or ratings",
        "Brand or authenticity",
        "Recommendation from someone I know",
        "How soon I can get the item",
        "Other"
      ]
    ],
    [
      "choice",
      "How do you usually first look for an item when shopping online?",
      [
        "Type the item name or a keyword",
        "Browse categories or filters",
        "Open a saved or recommended product link",
        "Look for a familiar shop or brand",
        "Other",
        "I do not shop online"
      ]
    ],
    [
      "choice",
      "How soon do you usually need these items after ordering?",
      [
        "Same day",
        "Within 1–2 days",
        "Within 3–5 days",
        "More than 5 days is fine",
        "It varies or I do not order online"
      ]
    ],
    [
      "checkbox",
      "Which website features would be most useful to you? Select up to three.",
      [
        "Search and filters",
        "Product reviews or ratings",
        "Order tracking",
        "Bundles or discounts",
        "Pickup or delivery notifications",
        "Clear return and refund process",
        "Upfront price and delivery fee"
      ]
    ],
    [
      "paragraph",
      "What is the biggest difficulty you face when buying these items, or what would make the process easier?",
      []
    ]
  ]
};
  const form = FormApp.create(survey.title, false);
  form.setDescription(survey.description);
  form.setConfirmationMessage(survey.confirmation);
  form.setCollectEmail(false);
  form.setLimitOneResponsePerUser(false);
  form.setPublishingSummary(false);

  form.addCheckboxItem()
    .setTitle(survey.consentTitle)
    .setHelpText(survey.consentHelp)
    .setChoiceValues([survey.consentOption])
    .setRequired(true);

  for (const [kind, title, options] of survey.questions) {
    if (kind === 'choice') {
      form.addMultipleChoiceItem().setTitle(title).setChoiceValues(options).setRequired(true);
    } else if (kind === 'scale') {
      form.addScaleItem().setTitle(title).setBounds(1, 5).setLabels(...options).setRequired(true);
    } else if (kind === 'checkbox') {
      const limit = FormApp.createCheckboxValidation().requireSelectAtMost(3).build();
      form.addCheckboxItem().setTitle(title).setChoiceValues(options).setValidation(limit).setRequired(true);
    } else if (kind === 'paragraph') {
      form.addParagraphTextItem().setTitle(title).setRequired(false);
    }
  }
  Logger.log(form.getEditUrl());
}
