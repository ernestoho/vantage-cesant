
export interface Person {
  name: string;
  age: string;
  cell: string;
  email: string;
  address: string;
  cityStateZip: string;
  employer: string;
  jobTitle: string;
  years: string;
}

export interface Dependent {
  name: string;
  relationship: string;
  age: string;
}

export interface Goal {
  name: string;
  shortTerm: boolean;
  midTerm: boolean;
  longTerm: boolean;
}

export interface FinancialData {
  client: Person;
  spouse: Person;
  addressSame: boolean;
  dependents: Dependent[];
  goals: Goal[];
  otherGoal: string;
  urgencyRatings: {
    cashFlow: string;
    emergencyFund: string;
    properProtection: string;
    estatePreservation: string;
    retirement: string;
    debt: string;
  };
  assets: {
    description: string;
    marketValue: string;
    costBasis: string;
  }[];
  financialHeadache: string;
  goalsReviewDate: string;
  monthlyBudget: 'Yes' | 'No' | '';
  savingsPlan: 'Yes' | 'No' | '';
  monthlySavings: string;
  will: 'Yes' | 'No' | '';
  willLastUpdate: string;
  trust: 'Yes' | 'No' | '';
  trustKind: string;
  trustPurpose: string;
  inheritanceExpected: 'Yes' | 'No' | '';
}
