export const OFFER_DELIVERY_QUEUE = 'OFFER_DELIVERY_QUEUE';
export const OFFER_DELIVERY_QUEUE_NAME = 'offer-delivery';

export interface OfferDeliveryJobData {
  offerId: string;
  candidateId: string;
  to: string;
  subject: string;
  text: string;
  letterS3Bucket: string;
  letterS3Key: string;
  candidateFullName: string;
}
